"""
局部文字替换、图片管理、统一页面尺寸、去白边与深度压缩路由。
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, File, Form, UploadFile

from app.schema.common import OperationResult
from app.schema.editor import (
    CompressPdfRequest,
    CropMarginsRequest,
    StandardizePagesRequest,
    TextReplaceRequest,
    TextSearchRequest,
)
from app.service.editor_service import editor_service

router = APIRouter(prefix="/api/editor", tags=["editor"])


@router.post("/search-text", response_model=OperationResult)
def search_text(request: TextSearchRequest) -> OperationResult:
    """查找 PDF 中指定文字并预览命中页数与次数。"""
    return editor_service.search_text(request)


@router.post("/replace-text", response_model=OperationResult)
def replace_text(request: TextReplaceRequest) -> OperationResult:
    """真删除式局部文字替换（自动匹配原字号、背景色并嵌入中文字体）。"""
    return editor_service.replace_text(request)


@router.get("/{doc_id}/images")
def list_images(doc_id: str) -> dict[str, list[dict[str, Any]]]:
    """列出文档内全部嵌入图片信息及预览缩略图。"""
    return {"images": editor_service.list_images(doc_id)}


@router.post("/{doc_id}/images/extract-zip", response_model=OperationResult)
def extract_images_zip(doc_id: str) -> OperationResult:
    """一键打包提取文档中全部原图。"""
    return editor_service.extract_all_images_zip(doc_id)


@router.post("/replace-image", response_model=OperationResult)
async def replace_image(
    docId: str = Form(...),
    targetXref: int = Form(...),
    imageFile: UploadFile = File(...),
) -> OperationResult:
    """原地替换指定 xref 的嵌入图片。"""
    data = await imageFile.read()
    return editor_service.replace_image(
        doc_id=docId,
        target_xref=targetXref,
        new_image_bytes=data,
        new_image_filename=imageFile.filename or "image.png",
    )


@router.post("/standardize-pages", response_model=OperationResult)
def standardize_pages(request: StandardizePagesRequest) -> OperationResult:
    """矢量无损统一页面尺寸。"""
    return editor_service.standardize_pages(request)


@router.post("/crop-margins", response_model=OperationResult)
def crop_margins(request: CropMarginsRequest) -> OperationResult:
    """智能自动切除多余白边。"""
    return editor_service.crop_margins(request)


@router.post("/compress", response_model=OperationResult)
def compress_pdf(request: CompressPdfRequest) -> OperationResult:
    """多档位深度压缩并反馈压缩率。"""
    return editor_service.compress_pdf(request)
