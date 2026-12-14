"""
全能格式互转（多图合 PDF、PDF 转高清图、表格转 Excel）、视觉对比、文档属性与解密路由。
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, File, Form, UploadFile

from app.schema.common import OperationResult
from app.schema.pro_convert import (
    ComparePdfsRequest,
    DocumentPropertiesUpdate,
    ExtractTablesRequest,
    PdfToImagesRequest,
)
from app.service.pro_convert_service import pro_convert_service

router = APIRouter(prefix="/api/pro", tags=["pro-convert"])


@router.post("/images-to-pdf", response_model=OperationResult)
async def images_to_pdf(
    files: list[UploadFile] = File(...),
    fitA4: bool = Form(default=True),
    outputName: str = Form(default="图片合成文档.pdf"),
) -> OperationResult:
    """将多张本地图片合成为一份高清 PDF。"""
    payload: list[tuple[str, bytes]] = []
    for item in files:
        payload.append((item.filename or "image.png", await item.read()))
    return pro_convert_service.images_to_pdf(payload, fit_a4=fitA4, output_name=outputName)


@router.post("/pdf-to-images", response_model=OperationResult)
def pdf_to_images(request: PdfToImagesRequest) -> OperationResult:
    """将 PDF 逐页导出为高清 PNG/JPG 图片包。"""
    return pro_convert_service.pdf_to_images_zip(request)


@router.post("/extract-tables", response_model=OperationResult)
def extract_tables(request: ExtractTablesRequest) -> OperationResult:
    """自动识别 PDF 内结构化表格并导出 Excel (.xlsx) 或 CSV。"""
    return pro_convert_service.extract_tables_to_excel(request)


@router.post("/compare", response_model=OperationResult)
def compare_pdfs(request: ComparePdfsRequest) -> OperationResult:
    """逐页对比两份 PDF 的视觉像素与文本差异。"""
    return pro_convert_service.compare_pdfs(request)


@router.get("/properties/{doc_id}")
def get_properties(doc_id: str) -> dict[str, Any]:
    """查看 PDF 文档详细属性元数据。"""
    return pro_convert_service.get_properties(doc_id)


@router.post("/properties", response_model=OperationResult)
def update_properties(request: DocumentPropertiesUpdate) -> OperationResult:
    """修改 PDF 文档属性元数据。"""
    return pro_convert_service.update_properties(request)


@router.post("/decrypt", response_model=OperationResult)
async def decrypt_pdf(
    file: UploadFile = File(...),
    password: str = Form(...),
) -> OperationResult:
    """输入密码解除加密 PDF 并保存为无密版。"""
    raw = await file.read()
    return pro_convert_service.decrypt_uploaded_pdf(file.filename or "encrypted.pdf", raw, password)
