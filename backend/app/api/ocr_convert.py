"""
高精度中文 OCR、高保真转 Word 与深度清理重构路由。
"""

from __future__ import annotations

from fastapi import APIRouter

from app.schema.common import OperationResult
from app.schema.ocr_convert import CleanupRebuildRequest, OcrRequest, PdfToWordRequest
from app.service.convert_service import convert_service
from app.service.ocr_service import ocr_service

router = APIRouter(prefix="/api", tags=["ocr-convert"])


@router.post("/ocr/run", response_model=OperationResult)
def run_ocr(request: OcrRequest) -> OperationResult:
    """执行高精度中文 OCR（支持双层可搜索 PDF / Markdown / 纯文本）。"""
    return ocr_service.run_ocr(request)


@router.post("/convert/pdf-to-word", response_model=OperationResult)
def pdf_to_word(request: PdfToWordRequest) -> OperationResult:
    """执行高保真 PDF 转 Word（自动区分电子版直解析与扫描件 OCR 重建）。"""
    return convert_service.pdf_to_word(request)


@router.post("/convert/cleanup", response_model=OperationResult)
def cleanup_pdf(request: CleanupRebuildRequest) -> OperationResult:
    """深度清理 PDF 元数据、隐藏 JS 脚本与批注并重构标准化结构。"""
    return convert_service.cleanup_and_rebuild(request)
