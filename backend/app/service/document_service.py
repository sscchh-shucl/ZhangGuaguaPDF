"""
文档上传、元数据解析、高清预览渲染与产出注册服务。
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

import pymupdf as fitz

from app.core.config import SETTINGS, AppSettings
from app.core.security import ValidationError, validate_pdf_bytes
from app.model.document import StoredDocument
from app.repository.document_repository import DocumentRepository, document_repository
from app.schema.common import DocumentInfo

logger = logging.getLogger(__name__)


def to_document_info(doc: StoredDocument) -> DocumentInfo:
    """将领域实体转换为 API 返回的 DocumentInfo Schema。"""
    return DocumentInfo(
        id=doc.id,
        filename=doc.filename,
        mediaType=doc.media_type,
        sizeBytes=doc.size_bytes,
        pageCount=doc.page_count,
        isPdf=doc.is_pdf,
        isOutput=doc.is_output,
        sourceDocId=doc.source_doc_id,
        operation=doc.operation,
        summary=doc.summary,
        createdAt=doc.created_at,
        downloadUrl=f"/api/documents/{doc.id}/download",
        metadata=doc.metadata,
    )


class DocumentService:
    """管理 PDF 文档的生命周期、校验与预览渲染。"""

    def __init__(
        self,
        repo: DocumentRepository = document_repository,
        settings: AppSettings = SETTINGS,
    ) -> None:
        self._repo = repo
        self._settings = settings

    def inspect_pdf_metadata(self, file_path: Path) -> tuple[int, dict[str, Any]]:
        """
        使用 PyMuPDF 安全打开并提取 PDF 页数、首页尺寸、是否疑似扫描件、表单域数量等关键特征。
        """
        try:
            with fitz.open(file_path) as pdf:
                page_count = pdf.page_count
                if page_count <= 0:
                    raise ValidationError("PDF document contains zero pages")
                if page_count > self._settings.max_pdf_pages:
                    raise ValidationError(
                        f"PDF exceeds maximum supported page count ({self._settings.max_pdf_pages})"
                    )
                if pdf.needs_pass:
                    raise ValidationError("Encrypted PDF requires decryption before processing")

                first_page = pdf[0]
                rect = first_page.rect

                # 抽样前 3 页统计可选字符数，辅助前端提示用户“该文档疑似扫描件，建议先做 OCR”
                sample_pages = min(page_count, 3)
                total_chars = 0
                image_count = 0
                widget_count = 0
                for idx in range(sample_pages):
                    pg = pdf[idx]
                    total_chars += len(pg.get_text("text").strip())
                    image_count += len(pg.get_images(full=True))
                for pg in pdf:
                    widget_count += sum(1 for _ in pg.widgets())

                is_likely_scanned = (total_chars / sample_pages) < 25 and image_count > 0
                toc = pdf.get_toc(simple=True)
                meta = {
                    "firstPageWidthPt": round(float(rect.width), 1),
                    "firstPageHeightPt": round(float(rect.height), 1),
                    "isLikelyScanned": is_likely_scanned,
                    "sampleAvgChars": round(total_chars / sample_pages, 1),
                    "bookmarkCount": len(toc),
                    "formFieldCount": widget_count,
                    "title": str((pdf.metadata or {}).get("title") or ""),
                    "author": str((pdf.metadata or {}).get("author") or ""),
                }
                return page_count, meta
        except ValidationError:
            raise
        except (fitz.FileDataError, RuntimeError, ValueError) as exc:
            logger.error("Failed to open PDF %s: %s", file_path.name, exc)
            raise ValidationError(f"Unable to parse PDF file: {exc}") from exc

    def upload_pdf(self, filename: str, content: bytes) -> DocumentInfo:
        """
        校验并保存用户上传的 PDF 文件，提取文档元数据并注册到仓储。
        """
        validate_pdf_bytes(content, self._settings.max_upload_size_bytes)
        doc_id, target_path, safe_name = self._repo.create_file_path(filename, is_output=False)
        if not safe_name.lower().endswith(".pdf"):
            safe_name = f"{safe_name}.pdf"

        target_path.write_bytes(content)
        try:
            page_count, metadata = self.inspect_pdf_metadata(target_path)
        except ValidationError:
            # 校验不通过时立即清理磁盘垃圾文件
            if target_path.exists():
                target_path.unlink()
            raise

        entity = StoredDocument(
            id=doc_id,
            filename=safe_name,
            stored_path=str(target_path),
            media_type="application/pdf",
            size_bytes=len(content),
            page_count=page_count,
            is_pdf=True,
            is_output=False,
            operation="upload",
            summary=f"已上传原件（{page_count} 页）",
            metadata=metadata,
        )
        self._repo.save_document(entity)
        logger.info("Uploaded PDF doc_id=%s pages=%d size=%d", doc_id, page_count, len(content))
        return to_document_info(entity)

    def register_output_file(
        self,
        file_path: Path,
        filename: str,
        media_type: str,
        operation: str,
        summary: str,
        source_doc_id: str | None = None,
        extra_meta: dict[str, Any] | None = None,
    ) -> DocumentInfo:
        """
        将各业务模块生成的输出文件统一登记到工作区索引，便于下载、历史查看及流转到下一步处理。
        """
        is_pdf = media_type == "application/pdf"
        page_count = 0
        metadata: dict[str, Any] = dict(extra_meta or {})
        if is_pdf:
            page_count, pdf_meta = self.inspect_pdf_metadata(file_path)
            metadata = {**pdf_meta, **metadata}

        size_bytes = file_path.stat().st_size
        doc_id = file_path.stem
        entity = StoredDocument(
            id=doc_id,
            filename=filename,
            stored_path=str(file_path),
            media_type=media_type,
            size_bytes=size_bytes,
            page_count=page_count,
            is_pdf=is_pdf,
            is_output=True,
            source_doc_id=source_doc_id,
            operation=operation,
            summary=summary,
            metadata=metadata,
        )
        self._repo.save_document(entity)
        return to_document_info(entity)

    def get_pdf_path(self, doc_id: str) -> tuple[StoredDocument, Path]:
        """获取文档实体并确认其为有效 PDF 文档。"""
        doc = self._repo.get_document(doc_id)
        if not doc.is_pdf:
            raise ValidationError("Target document is not a PDF file")
        return doc, Path(doc.stored_path)

    def render_page_png(self, doc_id: str, page_number: int, scale: float = 1.5) -> bytes:
        """
        将指定 1-based 页码渲染为 PNG 字节流，供前端实时预览和印章坐标拾取。
        限制最大缩放倍率防止恶意超大渲染消耗内存。
        """
        if scale < 0.4 or scale > 3.0:
            raise ValidationError("Preview scale must be between 0.4 and 3.0")
        doc, path = self.get_pdf_path(doc_id)
        if page_number < 1 or page_number > doc.page_count:
            raise ValidationError(f"Page number must be between 1 and {doc.page_count}")

        with fitz.open(path) as pdf:
            page = pdf[page_number - 1]
            matrix = fitz.Matrix(scale, scale)
            pix = page.get_pixmap(matrix=matrix, alpha=False)
            return pix.tobytes("png")

    def list_all(self) -> list[DocumentInfo]:
        """返回工作区内全部文档列表。"""
        return [to_document_info(d) for d in self._repo.list_documents()]

    def get_info(self, doc_id: str) -> DocumentInfo:
        """返回单个文档详情。"""
        return to_document_info(self._repo.get_document(doc_id))

    def get_download_target(self, doc_id: str) -> tuple[Path, str, str]:
        """返回下载路径、原始展示文件名及 MIME 类型。"""
        doc = self._repo.get_document(doc_id)
        return Path(doc.stored_path), doc.filename, doc.media_type

    def delete(self, doc_id: str) -> None:
        """删除单个文档。"""
        self._repo.delete_document(doc_id)

    def clear_all(self) -> int:
        """清空工作区。"""
        return self._repo.clear_workspace()


document_service = DocumentService()
