"""以 PDF 点为单位规划每个纸面。预览、浏览器输出和 Windows 打印共用。"""

from dataclasses import dataclass
from math import ceil
from typing import Literal

import pymupdf as fitz
from pydantic import BaseModel, Field

MM = 72 / 25.4


class Paper(BaseModel):
    key: str = "A4"
    width: float = Field(default=210 * MM, ge=36, le=3600)
    height: float = Field(default=297 * MM, ge=36, le=3600)
    mx: float = Field(default=0, ge=0, le=360)
    my: float = Field(default=0, ge=0, le=360)


class PrintOptions(BaseModel):
    paper: Paper = Field(default_factory=Paper)
    mode: Literal["size", "poster", "multiple", "booklet"] = "size"
    sizing: Literal["fit", "shrink", "actual", "custom"] = "fit"
    scale: float = Field(default=100, ge=10, le=500)
    overlap: float = Field(default=5, ge=0, le=30)
    orientation: Literal["auto", "portrait", "landscape"] = "auto"
    nup: Literal[2, 4, 6, 9, 16] = 4
    border: bool = False
    binding: Literal["left", "right"] = "left"
    duplex: Literal["single", "long", "short", "front", "back"] = "single"
    reverseBack: bool = False


class PrintRequest(BaseModel):
    pages: list[int]
    options: PrintOptions


def validate_pages(pages: list[int], count: int) -> None:
    if (not pages or len(pages) > count or
            any(type(p) is not int or not 1 <= p <= count for p in pages) or
            len(set(pages)) != len(pages)):
        raise ValueError("打印页码无效，请检查页码范围")


@dataclass
class Side:
    width: float
    height: float
    numbers: list[int | None]
    label: str
    # 源页码、目标区域、源页裁切区域
    placements: list[tuple[int, fitz.Rect, fitz.Rect]]
    clipped: bool = False


def layout(pdf: fitz.Document, pages: list[int], opt: PrintOptions) -> list[Side]:
    validate_pages(pages, len(pdf))
    paper = opt.paper
    if min(paper.width - 2 * paper.mx, paper.height - 2 * paper.my) < 30:
        raise ValueError("纸张的可打印区域过小")
    sides: list[Side] = []

    def sheet(numbers, landscape, label):
        if len(sides) >= 2000:
            raise ValueError("输出超过 2000 面，请缩小比例或分批打印")
        w, h, x, y = paper.width, paper.height, paper.mx, paper.my
        if landscape:
            w, h, x, y = h, w, y, x
        side = Side(w, h, numbers, label, [])
        sides.append(side)
        return side, fitz.Rect(x, y, w - x, h - y)

    if opt.mode in ("multiple", "booklet"):
        groups = []
        if opt.mode == "booklet":
            padded = [*pages, *([None] * (-len(pages) % 4))]
            for i in range(0, len(padded) // 2, 2):
                for pair in ([padded[-1-i], padded[i]], [padded[i+1], padded[-2-i]]):
                    groups.append(pair if opt.binding == "left" else pair[::-1])
            cols, rows = 2, 1
        else:
            cols, rows = {2: (2, 1), 4: (2, 2), 6: (3, 2), 9: (3, 3), 16: (4, 4)}[opt.nup]
            groups = [pages[i:i + opt.nup] for i in range(0, len(pages), opt.nup)]
        landscape = opt.mode == "booklet" or opt.orientation == "landscape" or (
            opt.orientation == "auto" and cols > rows)
        if not landscape and cols > rows:
            cols, rows = rows, cols
        for i, group in enumerate(groups):
            label = f"第 {i//2+1} 张" + ("背面" if i % 2 else "正面") if opt.mode == "booklet" else ""
            side, area = sheet(group, landscape, label)
            for j, number in enumerate(group):
                if number is None:
                    continue
                cw, ch = area.width / cols, area.height / rows
                x, y = area.x0 + j % cols * cw, area.y0 + j // cols * ch
                cell = fitz.Rect(x, y, x + cw, y + ch)
                side.placements.append((number, cell, pdf[number-1].rect))
    else:
        for number in pages:
            rect = pdf[number-1].rect
            landscape = opt.orientation == "landscape" or (
                opt.orientation == "auto" and rect.width > rect.height)
            side, area = sheet([number], landscape, "")
            w, h = area.width, area.height
            scale = opt.scale / 100
            if opt.mode == "poster":
                overlap = opt.overlap * MM
                if overlap >= min(w, h):
                    raise ValueError("重叠尺寸不能超过纸张的可打印范围")
                cols = max(1, ceil((rect.width * scale - overlap - 0.5) / (w - overlap)))
                rows = max(1, ceil((rect.height * scale - overlap - 0.5) / (h - overlap)))
                for row in range(rows):
                    for col in range(cols):
                        if row or col:
                            side, area = sheet([number], landscape, "")
                        side.label = f"第 {row+1}/{rows} 行 · 第 {col+1}/{cols} 列"
                        x, y = col * (w - overlap), row * (h - overlap)
                        clip = fitz.Rect(x/scale, y/scale, (x+w)/scale, (y+h)/scale) & rect
                        dest = fitz.Rect(area.x0, area.y0, area.x0 + clip.width * scale,
                                         area.y0 + clip.height * scale)
                        side.placements.append((number, dest, clip))
            else:
                fit = min(w / rect.width, h / rect.height)
                scale = {"fit": fit, "shrink": min(1, fit), "actual": 1, "custom": scale}[opt.sizing]
                dx, dy = (w - rect.width * scale) / 2, (h - rect.height * scale) / 2
                side.clipped = min(dx, dy) < -0.25
                target = fitz.Rect(area.x0 + dx, area.y0 + dy, area.x1 - dx, area.y1 - dy)
                dest = target & area
                clip = fitz.Rect((dest.x0-target.x0)/scale, (dest.y0-target.y0)/scale,
                                 (dest.x1-target.x0)/scale, (dest.y1-target.y0)/scale)
                side.placements.append((number, dest, clip))

    if opt.duplex in ("front", "back"):
        for i, side in enumerate(sides):
            if opt.mode != "booklet":
                side.label = f"第 {i//2+1} 张" + ("背面 " if i % 2 else "正面 ") + side.label
        sides = sides[1::2] if opt.duplex == "back" else sides[::2]
        if opt.duplex == "back" and opt.reverseBack:
            sides.reverse()
        if not sides:
            raise ValueError("当前范围没有背面，请选择更多页面")
    return sides


def compose(pdf: fitz.Document, out: fitz.Document, side: Side, opt: PrintOptions):
    """只复制本面涉及的源页，在临时副本中展平批注、表单及旋转。"""
    target = out.new_page(width=side.width, height=side.height)
    if not side.placements:
        return target
    with fitz.open() as source:
        for number, _, _ in side.placements:
            source.insert_pdf(pdf, from_page=number-1, to_page=number-1, links=False)
        source.bake()
        for i, (_, dest, clip) in enumerate(side.placements):
            page = source[i]
            if page.rotation:
                page.remove_rotation()
            if page.get_contents():
                target.show_pdf_page(dest, source, i, clip=clip)
            if opt.mode == "multiple" and opt.border:
                target.draw_rect(dest, width=0.5)
    return target
