"""
所见即所得「编辑 PDF」、填写与手写签名、以及可视化永久「密文涂黑 (Redact)」服务。
核心原则：
1. 编辑旧文字时采用 PyMuPDF Redaction 物理删除底层原字，保留背景和矢量线条，再以本机字体写回。
2. 密文涂黑开启 PDF_REDACT_IMAGE_PIXELS，连扫描图上的敏感像素都会彻底抹黑无法恢复。
"""

from __future__ import annotations

import base64
import io
import logging
import re
from pathlib import Path
from typing import Any

import numpy as np
import pymupdf as fitz
from PIL import Image

from app.service.paragraphs import paragraphs
from app.service.page_edit import absolute, clear_originals, font_key, image_bytes, normalized, write_text
from app.schema.wysiwyg import CleanPageRequest
from app.core.security import ValidationError
from app.repository.document_repository import DocumentRepository, document_repository
from app.schema.common import OperationResult
from app.schema.wysiwyg import ApplyRedactionRequest, ApplyWysiwygEditsRequest
from app.service.document_service import DocumentService, document_service

logger = logging.getLogger(__name__)

# 常见中文隐私数据正则模板（一键自动定位并永久涂黑）
REDACT_PRESETS: dict[str, re.Pattern[str]] = {
    "cn_phone": re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)"),
    "cn_idcard": re.compile(r"(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)"),
    "email": re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"),
    "bank_card": re.compile(r"(?<!\d)\d{16,19}(?!\d)"),
}


def _hex_to_rgb(color_hex: str) -> tuple[float, float, float]:
    cleaned = color_hex.lstrip("#")
    return (
        int(cleaned[0:2], 16) / 255.0,
        int(cleaned[2:4], 16) / 255.0,
        int(cleaned[4:6], 16) / 255.0,
    )


def _int_to_hex(color_int: int) -> str:
    r = (color_int >> 16) & 255
    g = (color_int >> 8) & 255
    b = color_int & 255
    return f"#{r:02X}{g:02X}{b:02X}"


def _decode_data_url_png(data_url: str, opacity: float = 1.0) -> bytes:
    """安全解码前端传入的 base64 Data URL 图片并按透明度处理为标准 RGBA PNG。"""
    if "," not in data_url:
        raise ValidationError("Invalid image Data URL format")
    _, b64_part = data_url.split(",", maxsplit=1)
    try:
        raw = base64.b64decode(b64_part)
    except ValueError as exc:
        raise ValidationError("Failed to decode base64 image payload") from exc
    if len(raw) > 20 * 1024 * 1024:
        raise ValidationError("Overlay image exceeds 20 MB limit")

    try:
        from PIL import ImageOps
        with Image.open(io.BytesIO(raw)) as source:
            if source.width * source.height > 50_000_000:
                raise ValidationError("图片像素过大，请先压缩")
            img = ImageOps.exif_transpose(source).convert("RGBA")
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValidationError("无法读取图片，请更换有效文件") from exc
    if opacity < 1:
        arr = np.array(img, dtype=np.uint8)
        arr[:, :, 3] = np.clip(arr[:, :, 3].astype(np.float32) * opacity, 0, 255).astype(np.uint8)
        img = Image.fromarray(arr, mode="RGBA")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def extract_text(page):
    page_number = page.number + 1
    skipped = 0
    text_blocks = []
    text_dict = page.get_text("dict", flags=fitz.TEXTFLAGS_DICT & ~fitz.TEXT_PRESERVE_IMAGES)
    block_seq = 0
    for block in text_dict.get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            if line["dir"][0] < .999 or line.get("wmode"):
                skipped += 1
                continue
            spans = line.get("spans", [])
            if not spans:
                continue
            text = "".join(str(s.get("text", "")) for s in spans).strip()
            if not text or all(s.get("alpha", 255) == 0 for s in spans):
                continue
            bx0, by0, bx1, by1 = [float(v) for v in line["bbox"]]
            first_span = next((s for s in spans if str(s.get("text", "")).strip()), spans[0])
            font_size = round(float(first_span.get("size", 11.0)), 1)
            color_int = int(first_span.get("color", 0)) if isinstance(first_span.get("color"), int) else 0
            block_seq += 1
            text_blocks.append(
                {
                    "id": f"p{page_number}_tb_{block_seq}",
                    "page": page_number,
                    "text": text,
                    "fontSize": font_size,
                    "colorHex": _int_to_hex(color_int),
                    "rect": normalized(page, line["bbox"]),
                    "fontKey": font_key(first_span.get("font", "")),
                    "bold": bool(first_span.get("flags", 0) & 16),
                    "italic": bool(first_span.get("flags", 0) & 2),
                    "baseline": round(min(2, max(0, (first_span["origin"][1]-max(0, by0))/max(1, font_size))), 4),
                }
            )

    groups = paragraphs(page, text_blocks)
    return text_blocks, groups, skipped


class WysiwygService:
    """提供所见即所得 PDF 编辑与可视化密文涂黑服务。"""

    def __init__(
        self,
        repo: DocumentRepository = document_repository,
        doc_service: DocumentService = document_service,
    ) -> None:
        self._repo = repo
        self._doc_service = doc_service

    def get_editable_blocks(self, doc_id: str, page_number: int) -> dict[str, Any]:
        """
        提取指定页的所有可编辑文本行/块与图片外接框（归一化 0~1 坐标），
        供前端「编辑 PDF」模式直接在 PDF 页面上绘制可点选修改的虚线编辑框。
        """
        doc, source_path = self._doc_service.get_pdf_path(doc_id)
        if page_number < 1 or page_number > doc.page_count:
            raise ValidationError(f"Page number must be between 1 and {doc.page_count}")

        image_blocks: list[dict[str, Any]] = []

        with fitz.open(source_path) as pdf:
            page = pdf[page_number - 1]
            if page.rotation:
                page.remove_rotation()
            text_blocks, groups, skipped = extract_text(page)
            img_seq = 0
            for img_info in page.get_image_info(xrefs=True):
                bbox = img_info.get("bbox")
                if not bbox:
                    continue
                ix0, iy0, ix1, iy1 = [float(v) for v in bbox]
                if (ix1 - ix0) < 10 or (iy1 - iy0) < 10:
                    continue
                if (fitz.Rect(bbox) & page.rect).is_empty:
                    continue
                img_seq += 1
                image_blocks.append(
                    {
                        "id": f"p{page_number}_img_{img_seq}",
                        "page": page_number,
                        "xref": int(img_info.get("xref", 0)),
                        "rect": normalized(page, bbox),
                    }
                )

        return {"page": page_number, "skipped": skipped, "textBlocks": text_blocks, "paragraphs": groups, "imageBlocks": image_blocks}

    def preview(self, doc_id, page_no, clean: CleanPageRequest | None = None, box=None):
        doc, path = self._doc_service.get_pdf_path(doc_id)
        if not 1 <= page_no <= doc.page_count:
            raise ValidationError("页码不正确")
        with fitz.open(path) as pdf:
            page = pdf[page_no-1]
            if page.rotation:
                page.remove_rotation()
            if clean:
                clear_originals(page, clean.text, clean.images)
                scale = min(clean.scale, 4600/max(page.rect.width, page.rect.height))
                return page.get_pixmap(matrix=fitz.Matrix(scale, scale)).tobytes("png")
            return image_bytes(page, box)

    def flow(self, request, save=False):
        from app.service.flow import plan, render
        if request.addedImages or request.deletedImages or request.addedTexts:
            raise ValidationError("请先单独保存固定版式的修改和签名")
        doc, path = self._doc_service.get_pdf_path(request.docId)
        layout = plan(Path(path), request.textEdits, extract_text)
        if not save:
            return layout
        _, output, name = self._repo.create_file_path(f"{Path(doc.filename).stem}_已重排.pdf", is_output=True)
        render(path, output, layout, request.textEdits)
        message = f"已重排 {len(request.textEdits)} 处正文，共 {len(layout['pages'])} 页"
        info = self._doc_service.register_output_file(
            file_path=output, filename=name, media_type="application/pdf",
            operation="wysiwyg_edit", summary=message, source_doc_id=doc.id)
        return OperationResult(message=message, document=info, extra={"appliedCount": len(request.textEdits)})

    def apply_wysiwyg_edits(self, request: ApplyWysiwygEditsRequest) -> OperationResult:
        """
        将前端「编辑 PDF」与「填写和签名」产生的全部可视化修改一次性应用并保存为新 PDF。
        """
        total_ops = (
            len(request.textEdits)
            + len(request.addedTexts)
            + len(request.addedImages)
            + len(request.deletedImages)
            - sum(1 for i in request.addedImages if i.sourceRect and any(d.page == i.page and d.rect == i.sourceRect for d in request.deletedImages))
        )
        if total_ops == 0:
            raise ValidationError("没有任何待保存的编辑修改项")

        if request.flow:
            return self.flow(request, save=True)
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_已编辑.pdf", is_output=True)

        fonts_used = False
        with fitz.open(source_path) as pdf:
            pages = {obj.page for group in (request.textEdits, request.addedTexts,
                                             request.deletedImages, request.addedImages) for obj in group}
            for page_no in pages:
                if not 1 <= page_no <= pdf.page_count:
                    raise ValidationError("页码超出范围")
                page = pdf[page_no-1]
                if page.rotation:
                    page.remove_rotation()
                images = []
                for item in request.addedImages:
                    if item.page != page_no:
                        continue
                    if item.imageDataUrl:
                        raw = _decode_data_url_png(item.imageDataUrl, item.opacity)
                    elif item.sourceRect:
                        raw = image_bytes(page, item.sourceRect)
                        if item.opacity < 1:
                            raw = _decode_data_url_png("data:image/png;base64," + base64.b64encode(raw).decode(), item.opacity)
                    else:
                        raise ValidationError("缺少图片数据")
                    images.append((item, raw))
                edits = [e for e in request.textEdits if e.page == page_no]
                # 逐行清除段落原文，保留首行缩进、末行余白处的独立内容。
                clear_originals(page, [box for e in edits for box in (e.originalRects or [e.originalRect])],
                                [e.rect for e in request.deletedImages if e.page == page_no])
                for item, raw in images:
                    page.insert_image(absolute(page, item.rect), stream=raw, overlay=True,
                                      rotate=(-item.rotation) % 360, keep_proportion=not item.stretch)
                aliases: dict[str, str] = {}
                for e in edits:
                    if e.newText.strip():
                        write_text(page, e.rect or e.originalRect, e.newText, e, aliases)
                        fonts_used = True
                for item in request.addedTexts:
                    if item.page == page_no:
                        write_text(page, item.rect, item.text, item, aliases)
                        fonts_used = True

            if fonts_used:
                try:
                    pdf.subset_fonts()
                except RuntimeError as exc:
                    logger.warning("Font subsetting skipped after WYSIWYG edit: %s", exc)
            pdf.save(out_path, garbage=4, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="wysiwyg_edit",
            summary=f"已应用 {total_ops} 项可视化页面编辑/签名修改",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已成功保存 {total_ops} 项可视化编辑修改到新 PDF",
            document=doc_info,
            extra={"appliedCount": total_ops},
        )

    def apply_visual_redactions(self, request: ApplyRedactionRequest) -> OperationResult:
        """
        永久物理密文涂黑（对标 Acrobat Pro Redact）：
        同时支持手动鼠标框选区域、指定关键词以及手机号/身份证/邮箱/银行卡一键正则脱敏，
        底层文字和（可选）扫描图像素都会被不可逆清除。
        """
        if not request.boxes and not request.keywords and not request.presets:
            raise ValidationError("请至少在页面上框选一处密文区域，或输入关键词/勾选隐私脱敏模板")

        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        fill_rgb = _hex_to_rgb(request.fillColorHex)
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_已永久脱敏.pdf", is_output=True)

        redacted_count = 0
        with fitz.open(source_path) as pdf:
            # 1. 手动鼠标框选区域
            for box in request.boxes:
                if box.page < 1 or box.page > pdf.page_count:
                    raise ValidationError(f"Redaction page out of bounds: {box.page}")
                page = pdf[box.page - 1]
                pw, ph = float(page.rect.width), float(page.rect.height)
                x0, y0, x1, y1 = box.rect
                r = fitz.Rect(min(x0, x1) * pw, min(y0, y1) * ph, max(x0, x1) * pw, max(y0, y1) * ph)
                page.add_redact_annot(r, text=box.overlayText, fill=fill_rgb, text_color=(1, 1, 1))
                redacted_count += 1

            # 2. 关键词与隐私正则自动全文搜索脱敏
            clean_keywords = [k.strip() for k in request.keywords if k.strip()]
            patterns = [REDACT_PRESETS[p] for p in request.presets if p in REDACT_PRESETS]

            for page in pdf:
                for kw in clean_keywords:
                    for hit_rect in page.search_for(kw):
                        page.add_redact_annot(hit_rect, fill=fill_rgb)
                        redacted_count += 1

                if patterns:
                    page_text = page.get_text("text")
                    matched_tokens: set[str] = set()
                    for pat in patterns:
                        for m in pat.finditer(page_text):
                            matched_tokens.add(m.group(0))
                    for token in matched_tokens:
                        for hit_rect in page.search_for(token):
                            page.add_redact_annot(hit_rect, fill=fill_rgb)
                            redacted_count += 1

                image_mode = fitz.PDF_REDACT_IMAGE_PIXELS if request.redactImagePixels else fitz.PDF_REDACT_IMAGE_NONE
                page.apply_redactions(images=image_mode)

            if redacted_count == 0:
                raise ValidationError("未匹配到任何可涂黑的文本或区域")

            pdf.save(out_path, garbage=4, deflate=True, clean=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="visual_redact",
            summary=f"已永久密文涂黑 {redacted_count} 处敏感信息（底层数据已物理销毁）",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已完成永久密文涂黑（共销毁 {redacted_count} 处敏感数据，不可复制还原）",
            document=doc_info,
            extra={"redactedCount": redacted_count},
        )


wysiwyg_service = WysiwygService()
