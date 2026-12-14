"""页面内编辑。预览和导出共用坐标、原对象清理和图片提取逻辑。"""
from __future__ import annotations

import io
import math
from itertools import groupby
from functools import lru_cache

import pymupdf as fitz
from PIL import Image

from app.core.fonts import get_system_font_dirs, resolve_chinese_font_path
from app.core.security import ValidationError
from app.schema.wysiwyg import TextFormat


def font_key(name: str) -> str:
    lower = name.lower()
    for hint, key in (("fang", "fangsong"), ("kai", "kaiti"), ("simsun", "simsun"),
                      ("song", "simsun"), ("simhei", "simhei"), ("cour", "cour"),
                      ("times", "tiro"), ("helv", "helv"), ("arial", "helv")):
        if hint in lower:
            return key
    return "yahei"


def absolute(page, box):
    w, h = page.rect.width, page.rect.height
    rect = fitz.Rect(box[0]*w, box[1]*h, box[2]*w, box[3]*h) & page.rect
    if rect.is_empty or not all(math.isfinite(v) for v in box):
        raise ValidationError("对象位置超出页面，请调整后保存")
    return rect


def normalized(page, rect):
    r = fitz.Rect(rect) & page.rect
    return [round(v / scale, 7) for v, scale in zip(r, [page.rect.width, page.rect.height]*2)]


def match_image(page, box):
    rect = absolute(page, box)
    matches = [im for im in page.get_image_info(xrefs=True)
               if max(abs(x-y) for x, y in zip(fitz.Rect(im["bbox"]) & page.rect, rect)) < 0.1]
    if len(matches) != 1:
        raise ValidationError("无法单独定位这张图片，已保留原文档。请检查是否有重叠图片。")
    return matches[0]


def image_bytes(page, box):
    info = match_image(page, box)
    if info["width"] * info["height"] > 50_000_000:
        raise ValidationError("原图像素过大，请先压缩图片")
    xref = info["xref"]
    if xref:
        pix = fitz.Pixmap(page.parent, xref)
        if pix.colorspace and pix.colorspace.n > 3:
            pix = fitz.Pixmap(fitz.csRGB, pix)
        mask = page.parent.xref_get_key(xref, "SMask")
        if mask[0] == "xref":
            pix = fitz.Pixmap(pix, fitz.Pixmap(page.parent, int(mask[1].split()[0])))
        raw = pix.tobytes("png")
    else:
        block = next((b for b in page.get_text("dict")["blocks"]
                      if b["type"] == 1 and b["number"] == info["number"]), None)
        if block is None:
            raise ValidationError("无法提取此内嵌图片")
        raw = block["image"]
    a, b, c, d, _, _ = info["transform"]
    if (abs(a) > 0.01 and abs(b) > 0.01) or (abs(c) > 0.01 and abs(d) > 0.01):
        raise ValidationError("暂不支持斜切图片，请选择其他图片")
    with Image.open(io.BytesIO(raw)) as src:
        im = src.convert("RGBA")
        if a*d - b*c < 0:
            im = im.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        angle = int(round(math.degrees(math.atan2(b, a)) / 90)) * 90
        if angle:
            im = im.rotate(-angle, expand=True)
        bbox = fitz.Rect(info["bbox"])
        clip = bbox & page.rect
        if clip != bbox:
            im = im.crop((round((clip.x0-bbox.x0)*im.width/bbox.width),
                          round((clip.y0-bbox.y0)*im.height/bbox.height),
                          round((clip.x1-bbox.x0)*im.width/bbox.width),
                          round((clip.y1-bbox.y0)*im.height/bbox.height)))
        buf = io.BytesIO()
        im.save(buf, "PNG")
        return buf.getvalue()


def clear_originals(page, texts, images):
    # Redaction 操作会同时应用原文档已有的待处理密文标记。遇到此类页面不自动应用。
    if (images or texts) and any(page.annots(types=[fitz.PDF_ANNOT_REDACT])):
        raise ValidationError("这页有尚未应用的密文标记，请先处理这些标记")
    if images:
        all_images = page.get_image_info(xrefs=True)
        targets = [match_image(page, box) for box in images]
        others = [fitz.Rect(im["bbox"]) for im in all_images if im not in targets]
        for im in targets:
            r = fitz.Rect(im["bbox"]) & page.rect
            # 只在目标图片独占的范围内标记一个点，保留旁边的图、文字和矢量线。
            hit = None
            for fx in (.5, .05, .95, .25, .75):
                for fy in (.5, .05, .95, .25, .75):
                    x, y = r.x0+r.width*fx, r.y0+r.height*fy
                    marker = fitz.Rect(x-.25, y-.25, x+.25, y+.25)
                    if not any(marker.intersects(other) for other in others):
                        hit = marker
                        break
                if hit:
                    break
            if not hit:
                raise ValidationError("图片与其他图层完全重叠，无法安全移除，请还原此图片")
            page.add_redact_annot(hit, fill=False, cross_out=False)
        page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_REMOVE, graphics=0, text=fitz.PDF_REDACT_TEXT_NONE)
    if texts:
        for box in texts:
            r = absolute(page, box)
            inset = min(.15, r.width * .05)
            page.add_redact_annot(fitz.Rect(r.x0+inset, r.y0+r.height*.42, r.x1-inset, r.y0+r.height*.60),
                                  fill=False, cross_out=False)
        page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE, graphics=0)


@lru_cache(maxsize=12)
def _font(key: str):
    if key in ("helv", "tiro", "cour"):
        return key, None, fitz.Font(key)
    if key == "symbol":
        for directory in get_system_font_dirs():
            if (directory / "seguisym.ttf").exists():
                path = str(directory / "seguisym.ttf")
                return "gg_symbol", path, fitz.Font(fontfile=path)
    path = resolve_chinese_font_path(key)
    if path:
        return "gg_" + key, str(path), fitz.Font(fontfile=str(path))
    return "china-s", None, fitz.Font("china-s")


def write_text(page, box, text: str, fmt: TextFormat, aliases: dict[str, str]):
    if not text.strip():
        return
    rect = absolute(page, box)
    size = fmt.fontSize
    def choose(ch):
        for key in (fmt.fontKey, "yahei", "symbol"):
            if key in ("helv", "tiro", "cour") and not ch.isascii():
                continue
            alias, path, font = _font(key)
            if not font.has_glyph(ord(ch)):
                continue
            if path and key not in aliases:
                # 已保存 PDF 中可能存在同名字体子集，不能用它写入新字符。
                alias += "_edit"
                used = {f[4] for f in page.get_fonts()}
                while alias in used:
                    alias += "x"
                page.insert_font(fontname=alias, fontfile=path)
                aliases[key] = alias
            return key, aliases.get(key, alias)
        raise ValidationError(f"第 {page.number+1} 页缺少字符「{ch}」的字形，请更换字体")

    color = tuple(int(fmt.colorHex[i:i+2], 16)/255 for i in (1, 3, 5))
    step = fmt.lineHeight * size
    base = (fmt.baseline if fmt.baseline is not None else fmt.lineHeight/2 + .36) * size
    for i, line in enumerate(text.replace("\r", "").split("\n")):
        if not line.strip():
            continue
        y = rect.y0 + base + i*step
        line = line.replace("\t", "    ")
        runs = []
        for (key, alias), chars in groupby(line, choose):
            segment = "".join(chars)
            font = _font(key)[2]
            for run in (segment if fmt.spacing else [segment]):
                runs.append((alias, run, font.text_length(run, fontsize=size)))
        width = sum(w for _, _, w in runs) + fmt.spacing * (len(runs)-1)
        factor = {"left": 0, "center": .5, "right": 1}[fmt.align]
        indent = fmt.firstIndent if i == 0 and fmt.align == "left" else 0
        x = rect.x0 + indent + (rect.width-width)*factor
        if y > page.rect.height-.1*size or x < -.1 or x+width > page.rect.width+.5:
            raise ValidationError(f"第 {page.number+1} 页有文字超出页面，请换行、缩小字号或移动文本框")
        p = fitz.Point(max(0,x), y)
        opts = dict(fontsize=size, color=color, fill=color,
                    render_mode=2 if fmt.bold else 0, border_width=.035,
                    morph=(p, fitz.Matrix(1, 0, .22, 1, 0, 0)) if fmt.italic else None)
        cursor = p.x
        shape = page.new_shape()
        for alias, run, advance in runs:
            shape.insert_text((cursor, y), run, fontname=alias, **opts)
            cursor += advance + fmt.spacing
        shape.commit()
        for enabled, offset in ((fmt.underline, .12), (fmt.strike, -.31)):
            if enabled:
                yy = y + offset*size
                page.draw_line((x, yy), (x+width, yy), color=color, width=max(.45, size*.052))
