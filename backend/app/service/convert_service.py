"""
高保真 PDF 转 Word（.docx）与深度清理重构服务。
针对电子版 PDF 采用 pdf2docx 保留图文/表格/样式；
针对纯扫描件自动（或手动指定）结合 RapidOCR 识别后重建可编辑 Word 文档。
"""

from __future__ import annotations

import logging
from pathlib import Path

import pymupdf as fitz
import numpy as np
from docx import Document as WordDocument
from docx.oxml.ns import qn
from docx.shared import Pt
from pdf2docx import Converter
from PIL import Image

from app.core.security import parse_page_range
from app.repository.document_repository import DocumentRepository, document_repository
from app.schema.common import OperationResult
from app.schema.ocr_convert import CleanupRebuildRequest, PdfToWordRequest
from app.service.document_service import DocumentService, document_service
from app.service.ocr_service import OcrService, ocr_service

logger = logging.getLogger(__name__)


class ConvertService:
    """负责 PDF 与 Word 的高保真转换以及 PDF 结构深度清理。"""

    def __init__(
        self,
        repo: DocumentRepository = document_repository,
        doc_service: DocumentService = document_service,
        ocr_svc: OcrService = ocr_service,
    ) -> None:
        self._repo = repo
        self._doc_service = doc_service
        self._ocr_service = ocr_svc

    def pdf_to_word(self, request: PdfToWordRequest) -> OperationResult:
        """
        将 PDF 转换为可编辑的 .docx 文件，支持自动判断电子版与扫描件并选择最优引擎。
        """
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        stem = Path(source_doc.filename).stem

        with fitz.open(source_path) as pdf:
            target_indices = parse_page_range(request.pageRange, pdf.page_count)
            total_chars = sum(len(pdf[idx].get_text("text").strip()) for idx in target_indices)
            avg_chars = total_chars / max(1, len(target_indices))

        effective_strategy = request.strategy
        if effective_strategy == "auto":
            # 若目标页面平均可选字符不足 25 个，判定为扫描件，自动切换 OCR 重建 Word，避免转换出全是不可编辑截图的 Word
            effective_strategy = "ocr_docx" if avg_chars < 25 else "direct"

        _, out_path, out_name = self._repo.create_file_path(f"{stem}.docx", is_output=True)

        if effective_strategy == "direct":
            converter = Converter(str(source_path))
            try:
                converter.convert(str(out_path), pages=target_indices)
            finally:
                converter.close()

            doc_info = self._doc_service.register_output_file(
                file_path=out_path,
                filename=out_name,
                media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                operation="pdf_to_word_direct",
                summary=f"高保真排版解析转 Word（{len(target_indices)} 页）",
                source_doc_id=source_doc.id,
                extra_meta={"strategy": "direct", "convertedPages": len(target_indices)},
            )
            return OperationResult(
                message=f"已完成高保真 PDF 转 Word（采用排版直解析引擎，共 {len(target_indices)} 页）",
                document=doc_info,
                extra={"strategyUsed": "direct", "convertedPages": len(target_indices)},
            )

        # 扫描件 OCR -> 结构化 Word 模式
        word = WordDocument()
        normal_style = word.styles["Normal"]
        normal_style.font.name = "微软雅黑"
        normal_style.font.size = Pt(10.5)
        normal_style._element.rPr.rFonts.set(qn("w:eastAsia"), "微软雅黑")

        recognized_blocks = 0
        with fitz.open(source_path) as pdf:
            for pos, idx in enumerate(target_indices):
                page = pdf[idx]
                pix = page.get_pixmap(dpi=request.dpi, alpha=False)
                img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                items = self._ocr_service.recognize_page_image(np.array(img))
                recognized_blocks += len(items)
                paragraphs = self._ocr_service._group_lines_to_paragraphs(items)

                if pos > 0:
                    word.add_page_break()
                if not paragraphs:
                    word.add_paragraph(f"[第 {idx + 1} 页未识别到文本]")
                else:
                    for para_text in paragraphs:
                        p = word.add_paragraph(para_text)
                        for run in p.runs:
                            run.font.name = "微软雅黑"
                            run._element.rPr.rFonts.set(qn("w:eastAsia"), "微软雅黑")

        word.save(str(out_path))
        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            operation="pdf_to_word_ocr",
            summary=f"扫描件 OCR 转可编辑 Word（{len(target_indices)} 页，{recognized_blocks} 文本块）",
            source_doc_id=source_doc.id,
            extra_meta={"strategy": "ocr_docx", "recognizedBoxes": recognized_blocks},
        )
        return OperationResult(
            message=f"已通过高精度中文 OCR 将扫描件转为可编辑 Word（{len(target_indices)} 页，识别 {recognized_blocks} 处文本）",
            document=doc_info,
            extra={"strategyUsed": "ocr_docx", "recognizedBoxes": recognized_blocks},
        )

    def cleanup_and_rebuild(self, request: CleanupRebuildRequest) -> OperationResult:
        """
        深度清理 PDF 中的敏感元数据、隐藏 JavaScript 脚本及冗余对象，重新标准化输出。
        """
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_已清理重构.pdf", is_output=True)

        removed_js = 0
        removed_annots = 0
        with fitz.open(source_path) as pdf:
            if request.removeMetadata:
                pdf.set_metadata({})
                pdf.del_xml_metadata()

            if request.removeJavaScript:
                # 清理文档级 OpenAction、AA 与对象级 JS/JavaScript 条目
                catalog_xref = pdf.pdf_catalog()
                for key in ("OpenAction", "AA"):
                    val = pdf.xref_get_key(catalog_xref, key)
                    if val and val[0] != "null":
                        pdf.xref_set_key(catalog_xref, key, "null")
                        removed_js += 1

                for xref in range(1, pdf.xref_length()):
                    try:
                        obj_str = pdf.xref_object(xref, compressed=False)
                    except RuntimeError:
                        continue
                    if "/JavaScript" in obj_str or "/JS " in obj_str or "/JS(" in obj_str:
                        for js_key in ("JS", "JavaScript", "AA"):
                            kv = pdf.xref_get_key(xref, js_key)
                            if kv and kv[0] != "null":
                                pdf.xref_set_key(xref, js_key, "null")
                                removed_js += 1

            if request.removeAnnotations:
                for page in pdf:
                    annot = page.first_annot
                    while annot is not None:
                        next_annot = annot.next
                        page.delete_annot(annot)
                        removed_annots += 1
                        annot = next_annot

            pdf.save(
                out_path,
                garbage=4,
                deflate=True,
                clean=True,
                linear=request.linearize,
            )

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="cleanup_rebuild",
            summary=f"清理重构完成（清除 JS 项 {removed_js} 处，批注 {removed_annots} 处）",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已完成 PDF 深度清理与结构重构（清除脚本条目 {removed_js} 处，移除批注 {removed_annots} 处）",
            document=doc_info,
            extra={
                "removedJsCount": removed_js,
                "removedAnnotations": removed_annots,
                "originalSizeBytes": source_doc.size_bytes,
                "newSizeBytes": doc_info.sizeBytes,
            },
        )


convert_service = ConvertService()
