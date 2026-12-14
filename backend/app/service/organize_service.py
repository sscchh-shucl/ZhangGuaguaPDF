"""
Acrobat 风格「组织页面」与「页眉页脚/页码」业务服务：
支持拖拽重排、批量旋转、删除页、插入空白页、插入其他 PDF、提取选中页、按页数/分段拆分以及中文页眉页脚与页码。
"""

from __future__ import annotations

import logging
import zipfile
from datetime import datetime
from pathlib import Path

import pymupdf as fitz

from app.core.fonts import resolve_chinese_font_path
from app.core.security import ValidationError, parse_page_range, sanitize_filename
from app.repository.document_repository import DocumentRepository, document_repository
from app.schema.common import OperationResult
from app.schema.organize import (
    ExtractPagesRequest,
    HeaderFooterRequest,
    InsertPdfRequest,
    OrganizePagesRequest,
    SplitPdfRequest,
)
from app.service.document_service import DocumentService, document_service

logger = logging.getLogger(__name__)
MM_TO_PT = 72.0 / 25.4


def _hex_to_rgb(color_hex: str) -> tuple[float, float, float]:
    """将十六进制颜色转换为 PyMuPDF 0~1 RGB 三元组。"""
    cleaned = color_hex.lstrip("#")
    return (
        int(cleaned[0:2], 16) / 255.0,
        int(cleaned[2:4], 16) / 255.0,
        int(cleaned[4:6], 16) / 255.0,
    )


class OrganizeService:
    """实现可视化页面组织与中文页眉页脚排版服务。"""

    def __init__(
        self,
        repo: DocumentRepository = document_repository,
        doc_service: DocumentService = document_service,
    ) -> None:
        self._repo = repo
        self._doc_service = doc_service

    def organize_pages(self, request: OrganizePagesRequest) -> OperationResult:
        """按前端可视化编排计划（排序/删除/旋转/插入空白页）一次性无损重建 PDF。"""
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_页面编排.pdf", is_output=True)

        with fitz.open(source_path) as src_pdf, fitz.open() as dst_pdf:
            for item in request.plan:
                if item.sourcePage is None:
                    dst_pdf.new_page(width=item.blankWidth, height=item.blankHeight)
                else:
                    if item.sourcePage < 1 or item.sourcePage > src_pdf.page_count:
                        raise ValidationError(f"Page number out of bounds: {item.sourcePage}")
                    idx = item.sourcePage - 1
                    dst_pdf.insert_pdf(src_pdf, from_page=idx, to_page=idx)
                    if item.rotateDelta:
                        pg = dst_pdf[-1]
                        pg.set_rotation((pg.rotation + item.rotateDelta) % 360)

            dst_pdf.save(out_path, garbage=4, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="organize_pages",
            summary=f"已完成页面组织编排（最终 {len(request.plan)} 页）",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已完成页面重排与调整（当前共 {len(request.plan)} 页）",
            document=doc_info,
            extra={"pageCount": len(request.plan)},
        )

    def extract_pages(self, request: ExtractPagesRequest) -> OperationResult:
        """提取指定页码列表另存为新 PDF 文档。"""
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        stem = Path(source_doc.filename).stem
        raw_name = request.outputName or f"{stem}_提取{len(request.pages)}页.pdf"
        safe_name = sanitize_filename(raw_name, default_ext=".pdf")
        if not safe_name.lower().endswith(".pdf"):
            safe_name += ".pdf"
        _, out_path, out_name = self._repo.create_file_path(safe_name, is_output=True)

        with fitz.open(source_path) as src_pdf, fitz.open() as dst_pdf:
            for pno in request.pages:
                if pno < 1 or pno > src_pdf.page_count:
                    raise ValidationError(f"Page number out of bounds: {pno}")
                dst_pdf.insert_pdf(src_pdf, from_page=pno - 1, to_page=pno - 1)
            dst_pdf.save(out_path, garbage=4, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="extract_pages",
            summary=f"已提取 {len(request.pages)} 页为独立 PDF",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已成功提取 {len(request.pages)} 页为新 PDF",
            document=doc_info,
        )

    def split_pdf(self, request: SplitPdfRequest) -> OperationResult:
        """按每 N 页、单页或自定义分段拆分 PDF 并打包为 ZIP 下载。"""
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_拆分结果.zip", is_output=True)

        chunks: list[tuple[str, list[int]]] = []
        with fitz.open(source_path) as src_pdf:
            total = src_pdf.page_count
            if request.mode == "single":
                for i in range(total):
                    chunks.append((f"{stem}_第{i + 1:03d}页.pdf", [i]))
            elif request.mode == "every_n":
                step = request.pagesPerChunk
                part_idx = 1
                for start in range(0, total, step):
                    end = min(total, start + step)
                    chunks.append((f"{stem}_分段{part_idx:02d}_第{start + 1}-{end}页.pdf", list(range(start, end))))
                    part_idx += 1
            elif request.mode == "ranges":
                raw = (request.rangesText or "").replace("；", ";").strip()
                if not raw:
                    raise ValidationError("请输入拆分分段范围，例如：1-3; 4-6")
                segments = [seg.strip() for seg in raw.split(";") if seg.strip()]
                for seg_idx, seg in enumerate(segments, start=1):
                    indices = parse_page_range(seg, total)
                    chunks.append((f"{stem}_分段{seg_idx:02d}_{seg.replace(',', '_')}.pdf", indices))

            with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                for fname, page_indices in chunks:
                    with fitz.open() as sub:
                        for idx in page_indices:
                            sub.insert_pdf(src_pdf, from_page=idx, to_page=idx)
                        zf.writestr(fname, sub.tobytes(garbage=3, deflate=True))

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/zip",
            operation="split_pdf",
            summary=f"已拆分为 {len(chunks)} 个独立 PDF（ZIP 压缩包）",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已完成文档拆分，共生成 {len(chunks)} 份独立 PDF（已打包为 ZIP）",
            document=doc_info,
            extra={"chunkCount": len(chunks)},
        )

    def insert_pdf(self, request: InsertPdfRequest) -> OperationResult:
        """将另一份 PDF 插入到当前 PDF 的指定页之后（afterPage=0 表示插在首页之前）。"""
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        insert_doc, insert_path = self._doc_service.get_pdf_path(request.insertDocId)
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_已插入页面.pdf", is_output=True)

        with fitz.open(source_path) as base_pdf, fitz.open(insert_path) as extra_pdf:
            if request.afterPage > base_pdf.page_count:
                raise ValidationError(f"Insert position out of bounds (0-{base_pdf.page_count})")
            insert_at = request.afterPage if request.afterPage < base_pdf.page_count else -1
            base_pdf.insert_pdf(extra_pdf, start_at=insert_at)
            final_pages = base_pdf.page_count
            base_pdf.save(out_path, garbage=4, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="insert_pdf",
            summary=f"已插入「{insert_doc.filename}」（{insert_doc.page_count} 页），当前共 {final_pages} 页",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已将「{insert_doc.filename}」插入文档（总页数：{final_pages} 页）",
            document=doc_info,
        )

    def add_header_footer(self, request: HeaderFooterRequest) -> OperationResult:
        """
        嵌入 Windows 本机真实中文字体添加页眉、页脚与自动页码，并对字体执行子集化控制体积。
        """
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        font_path = resolve_chinese_font_path(request.fontKey)
        measure_font = fitz.Font(fontfile=str(font_path)) if font_path else fitz.Font("china-s")
        rgb = _hex_to_rgb(request.colorHex)
        margin_pt = request.marginMm * MM_TO_PT
        today_str = datetime.now().strftime("%Y-%m-%d")

        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_页眉页脚.pdf", is_output=True)

        def render_template(tpl: str, page_no: int, total_no: int) -> str:
            return (
                tpl.replace("{page}", str(page_no))
                .replace("{total}", str(total_no))
                .replace("{date}", today_str)
                .strip()
            )

        with fitz.open(source_path) as pdf:
            target_indices = parse_page_range(request.pageRange, pdf.page_count)
            if request.skipFirstPage and 0 in target_indices:
                target_indices = [i for i in target_indices if i != 0]

            total_pages = pdf.page_count
            font_alias = "zhhf" if font_path else "china-s"

            for seq, idx in enumerate(target_indices):
                page = pdf[idx]
                if font_path is not None:
                    page.insert_font(fontname=font_alias, fontfile=str(font_path))

                pw = float(page.rect.width)
                ph = float(page.rect.height)
                display_num = request.startNumber + seq

                slots = [
                    (request.headerLeft, "left", margin_pt + request.fontSize),
                    (request.headerCenter, "center", margin_pt + request.fontSize),
                    (request.headerRight, "right", margin_pt + request.fontSize),
                    (request.footerLeft, "left", ph - margin_pt),
                    (request.footerCenter, "center", ph - margin_pt),
                    (request.footerRight, "right", ph - margin_pt),
                ]

                for raw_tpl, align, y_pos in slots:
                    text = render_template(raw_tpl, display_num, total_pages)
                    if not text:
                        continue
                    tw = measure_font.text_length(text, fontsize=request.fontSize)
                    if align == "left":
                        x_pos = margin_pt
                    elif align == "center":
                        x_pos = (pw - tw) / 2.0
                    else:
                        x_pos = max(margin_pt, pw - margin_pt - tw)
                    page.insert_text(
                        fitz.Point(x_pos, y_pos),
                        text,
                        fontname=font_alias,
                        fontsize=request.fontSize,
                        color=rgb,
                    )

            try:
                pdf.subset_fonts()
            except RuntimeError as exc:
                logger.warning("Font subsetting skipped for header/footer PDF: %s", exc)
            pdf.save(out_path, garbage=3, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="header_footer",
            summary=f"已为 {len(target_indices)} 页添加中文页眉/页脚与页码",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已完成页眉页脚与页码添加（共处理 {len(target_indices)} 页）",
            document=doc_info,
        )


organize_service = OrganizeService()
