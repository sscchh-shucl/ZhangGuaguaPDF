"""
专业 PDF 阅读器与可视化批注业务服务：
1. 提供全页尺寸与书签树元信息（支撑连续滚动、双页对开与目录跳转）。
2. 提取页面归一化文字层坐标（支撑阅读器内直接划词选择与复制文本）。
3. 全文检索返回精确高亮框与上下文摘录。
4. 将高亮、下划线、矩形、箭头、自由画笔及中文字体批注原生落盘到 PDF（自动字体子集化）。
5. 快捷单页旋转与本地文件直接打开。
"""

from __future__ import annotations

import logging
import math
from pathlib import Path
from typing import Any

import pymupdf as fitz

from app.core.fonts import resolve_chinese_font_path
from app.core.security import ValidationError
from app.repository.document_repository import DocumentRepository, document_repository
from app.schema.common import DocumentInfo, OperationResult
from app.schema.reader import (
    PageDimension,
    ReaderDocumentMeta,
    ReaderSearchRequest,
    RotatePageRequest,
    SaveAnnotationsRequest,
)
from app.service.document_service import DocumentService, document_service

logger = logging.getLogger(__name__)


def _hex_to_rgb(color_hex: str) -> tuple[float, float, float]:
    """将十六进制颜色字符串转换为 PyMuPDF 0~1 RGB 三元组。"""
    cleaned = color_hex.lstrip("#")
    return (
        int(cleaned[0:2], 16) / 255.0,
        int(cleaned[2:4], 16) / 255.0,
        int(cleaned[4:6], 16) / 255.0,
    )


class ReaderService:
    """提供专业桌面 PDF 阅读器的核心底层服务。"""

    def __init__(
        self,
        repo: DocumentRepository = document_repository,
        doc_service: DocumentService = document_service,
    ) -> None:
        self._repo = repo
        self._doc_service = doc_service

    def open_local_pdf(self, file_path_str: str) -> DocumentInfo:
        """
        供桌面原生窗口通过本地文件路径直接加载 PDF（用于双击打开、拖入打开、原生文件框）。
        仍严格复用 upload_pdf 的 PDF 魔数、大小与页数安全校验。
        """
        raw_path = Path(file_path_str.strip().strip('"'))
        if not raw_path.is_file():
            raise ValidationError(f"找不到指定的本地文件：{raw_path}")
        if raw_path.suffix.lower() != ".pdf":
            raise ValidationError("目前仅支持打开 .pdf 格式文档")
        data = raw_path.read_bytes()
        return self._doc_service.upload_pdf(raw_path.name, data)

    def get_reader_meta(self, doc_id: str) -> ReaderDocumentMeta:
        """一次性返回文档所有页面的尺寸、旋转角与目录书签树。"""
        source_doc, source_path = self._doc_service.get_pdf_path(doc_id)
        pages: list[PageDimension] = []
        bookmarks: list[dict[str, int | str]] = []

        with fitz.open(source_path) as pdf:
            for idx, page in enumerate(pdf):
                rect = page.rect
                pages.append(
                    PageDimension(
                        page=idx + 1,
                        width=round(float(rect.width), 2),
                        height=round(float(rect.height), 2),
                        rotation=int(page.rotation),
                    )
                )
            for item in pdf.get_toc(simple=True):
                bookmarks.append(
                    {
                        "level": int(item[0]),
                        "title": str(item[1]),
                        "page": max(1, min(pdf.page_count, int(item[2]))),
                    }
                )

        return ReaderDocumentMeta(
            docId=source_doc.id,
            filename=source_doc.filename,
            pageCount=len(pages),
            pages=pages,
            bookmarks=bookmarks,
        )

    def get_page_text_layer(self, doc_id: str, page_number: int) -> dict[str, Any]:
        """
        提取指定页的归一化文本行坐标，供前端渲染透明可选中/可复制文字层。
        """
        doc, source_path = self._doc_service.get_pdf_path(doc_id)
        if page_number < 1 or page_number > doc.page_count:
            raise ValidationError(f"Page number must be between 1 and {doc.page_count}")

        spans_out: list[dict[str, Any]] = []
        with fitz.open(source_path) as pdf:
            page = pdf[page_number - 1]
            pw = max(1.0, float(page.rect.width))
            ph = max(1.0, float(page.rect.height))
            text_dict = page.get_text("dict")
            for block in text_dict.get("blocks", []):
                if block.get("type") != 0:
                    continue
                for line in block.get("lines", []):
                    line_spans = line.get("spans", [])
                    if not line_spans:
                        continue
                    text = "".join(str(s.get("text", "")) for s in line_spans)
                    if not text.strip():
                        continue
                    bx0, by0, bx1, by1 = [float(v) for v in line["bbox"]]
                    spans_out.append(
                        {
                            "text": text,
                            "x": round(max(0.0, bx0 / pw), 5),
                            "y": round(max(0.0, by0 / ph), 5),
                            "w": round(max(0.002, (bx1 - bx0) / pw), 5),
                            "h": round(max(0.002, (by1 - by0) / ph), 5),
                        }
                    )

        return {"page": page_number, "items": spans_out}

    def search_in_reader(self, request: ReaderSearchRequest) -> dict[str, Any]:
        """
        全文检索关键词并返回每一处命中的归一化矩形框与上下文摘录，供阅读器直接高亮跳转。
        """
        _, source_path = self._doc_service.get_pdf_path(request.docId)
        matches: list[dict[str, Any]] = []

        with fitz.open(source_path) as pdf:
            for page_idx, page in enumerate(pdf):
                rects = page.search_for(request.query)
                if not rects:
                    continue
                pw = max(1.0, float(page.rect.width))
                ph = max(1.0, float(page.rect.height))
                full_text = page.get_text("text")

                for hit_idx, rect in enumerate(rects):
                    if request.caseSensitive:
                        clip_txt = page.get_text("text", clip=rect + (-2, -2, 2, 2))
                        if request.query not in clip_txt:
                            continue
                    # 截取简短上下文用于左侧搜索结果列表展示
                    pos = full_text.lower().find(request.query.lower())
                    if pos >= 0:
                        start = max(0, pos - 16)
                        end = min(len(full_text), pos + len(request.query) + 24)
                        snippet = full_text[start:end].replace("\n", " ").strip()
                    else:
                        snippet = request.query

                    matches.append(
                        {
                            "id": f"p{page_idx + 1}_{hit_idx}",
                            "page": page_idx + 1,
                            "snippet": snippet,
                            "rect": [
                                round(float(rect.x0) / pw, 5),
                                round(float(rect.y0) / ph, 5),
                                round(float(rect.x1) / pw, 5),
                                round(float(rect.y1) / ph, 5),
                            ],
                        }
                    )

        return {"total": len(matches), "matches": matches}

    def save_annotations(self, request: SaveAnnotationsRequest) -> OperationResult:
        """
        将前端交互绘制的全部可视化批注（荧光笔高亮、下划线、方框、箭头、画笔涂鸦、中文文字批注）
        真实写入 PDF，保留所有原生矢量清晰度并对嵌入的中文字体执行子集化。
        """
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        font_path = resolve_chinese_font_path(request.fontKey)
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_已批注.pdf", is_output=True)

        applied = 0
        embedded_text_used = False

        with fitz.open(source_path) as pdf:
            for item in request.annotations:
                if item.page < 1 or item.page > pdf.page_count:
                    raise ValidationError(f"Annotation page out of bounds: {item.page}")
                page = pdf[item.page - 1]
                pw = float(page.rect.width)
                ph = float(page.rect.height)
                rgb = _hex_to_rgb(item.colorHex)

                if item.type == "highlight" and item.rect and len(item.rect) == 4:
                    x0, y0, x1, y1 = item.rect
                    r = fitz.Rect(min(x0, x1) * pw, min(y0, y1) * ph, max(x0, x1) * pw, max(y0, y1) * ph)
                    shape = page.new_shape()
                    shape.draw_rect(r)
                    shape.finish(color=None, fill=rgb, fill_opacity=item.opacity)
                    shape.commit(overlay=True)
                    applied += 1

                elif item.type == "underline" and item.rect and len(item.rect) == 4:
                    x0, y0, x1, y1 = item.rect
                    y_line = max(y0, y1) * ph
                    shape = page.new_shape()
                    shape.draw_line(fitz.Point(min(x0, x1) * pw, y_line), fitz.Point(max(x0, x1) * pw, y_line))
                    shape.finish(color=rgb, width=max(1.5, item.strokeWidth))
                    shape.commit(overlay=True)
                    applied += 1

                elif item.type == "rect" and item.rect and len(item.rect) == 4:
                    x0, y0, x1, y1 = item.rect
                    r = fitz.Rect(min(x0, x1) * pw, min(y0, y1) * ph, max(x0, x1) * pw, max(y0, y1) * ph)
                    shape = page.new_shape()
                    shape.draw_rect(r)
                    shape.finish(color=rgb, width=item.strokeWidth, stroke_opacity=max(0.5, item.opacity))
                    shape.commit(overlay=True)
                    applied += 1

                elif item.type == "arrow" and item.points and len(item.points) >= 2:
                    p_start = fitz.Point(item.points[0][0] * pw, item.points[0][1] * ph)
                    p_end = fitz.Point(item.points[-1][0] * pw, item.points[-1][1] * ph)
                    dx = p_end.x - p_start.x
                    dy = p_end.y - p_start.y
                    angle = math.atan2(dy, dx)
                    head_len = max(10.0, item.strokeWidth * 4.5)
                    left_pt = fitz.Point(
                        p_end.x - head_len * math.cos(angle - math.pi / 6),
                        p_end.y - head_len * math.sin(angle - math.pi / 6),
                    )
                    right_pt = fitz.Point(
                        p_end.x - head_len * math.cos(angle + math.pi / 6),
                        p_end.y - head_len * math.sin(angle + math.pi / 6),
                    )
                    shape = page.new_shape()
                    shape.draw_line(p_start, p_end)
                    shape.draw_polyline([left_pt, p_end, right_pt])
                    shape.finish(color=rgb, width=item.strokeWidth, lineCap=1, lineJoin=1)
                    shape.commit(overlay=True)
                    applied += 1

                elif item.type == "ink" and item.points and len(item.points) >= 2:
                    pts = [fitz.Point(pt[0] * pw, pt[1] * ph) for pt in item.points]
                    shape = page.new_shape()
                    shape.draw_polyline(pts)
                    shape.finish(
                        color=rgb,
                        width=item.strokeWidth,
                        stroke_opacity=max(0.4, item.opacity),
                        lineCap=1,
                        lineJoin=1,
                    )
                    shape.commit(overlay=True)
                    applied += 1

                elif item.type == "text" and item.rect and len(item.rect) == 4 and item.text:
                    x0, y0, x1, y1 = item.rect
                    font_alias = "zhannot"
                    if font_path is not None:
                        page.insert_font(fontname=font_alias, fontfile=str(font_path))
                    else:
                        font_alias = "china-s"
                    # 淡黄或浅底便签框保证文字批注清晰易读
                    box = fitz.Rect(
                        x0 * pw,
                        y0 * ph,
                        max((x0 + 0.16) * pw, x1 * pw),
                        max((y0 + 0.05) * ph, y1 * ph),
                    )
                    shape = page.new_shape()
                    shape.draw_rect(box)
                    shape.finish(color=rgb, fill=(1.0, 0.99, 0.92), width=0.9, fill_opacity=0.92)
                    shape.commit(overlay=True)
                    page.insert_textbox(
                        box + (4, 3, -4, -3),
                        item.text,
                        fontname=font_alias,
                        fontsize=item.fontSize,
                        color=rgb,
                    )
                    embedded_text_used = True
                    applied += 1

            if embedded_text_used:
                try:
                    pdf.subset_fonts()
                except RuntimeError as exc:
                    logger.warning("Font subsetting skipped for annotated PDF: %s", exc)
            pdf.save(out_path, garbage=3, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="reader_annotate",
            summary=f"已保存 {applied} 条阅读批注到 PDF",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已成功将 {applied} 条批注永久保存到新 PDF 文档",
            document=doc_info,
            extra={"appliedAnnotations": applied},
        )

    def rotate_page(self, request: RotatePageRequest) -> OperationResult:
        """在阅读器中一键旋转指定页面方向并保存。"""
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_已旋转.pdf", is_output=True)

        with fitz.open(source_path) as pdf:
            if request.page < 1 or request.page > pdf.page_count:
                raise ValidationError(f"Page number out of bounds: {request.page}")
            page = pdf[request.page - 1]
            page.set_rotation((page.rotation + request.angle) % 360)
            pdf.save(out_path, garbage=3, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="rotate_page",
            summary=f"已将第 {request.page} 页旋转 {request.angle}°",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已将第 {request.page} 页旋转 {request.angle}°",
            document=doc_info,
        )


reader_service = ReaderService()
