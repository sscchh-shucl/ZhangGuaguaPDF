"""
专业 PDF 阅读器与批注路由。
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter

from app.schema.common import DocumentInfo, OperationResult
from app.schema.reader import (
    OpenLocalPdfRequest,
    ReaderDocumentMeta,
    ReaderSearchRequest,
    RotatePageRequest,
    SaveAnnotationsRequest,
)
from app.service.reader_service import reader_service

router = APIRouter(prefix="/api/reader", tags=["reader"])


@router.post("/open-local", response_model=DocumentInfo)
def open_local_pdf(request: OpenLocalPdfRequest) -> DocumentInfo:
    """桌面端直接通过本地文件路径加载 PDF 文档。"""
    return reader_service.open_local_pdf(request.filePath)


@router.get("/{doc_id}/meta", response_model=ReaderDocumentMeta)
def get_reader_meta(doc_id: str) -> ReaderDocumentMeta:
    """获取文档全页尺寸与书签目录树。"""
    return reader_service.get_reader_meta(doc_id)


@router.get("/{doc_id}/page/{page_number}/text-layer")
def get_page_text_layer(doc_id: str, page_number: int) -> dict[str, Any]:
    """获取单页归一化透明文本层数据，支持划词选中与复制。"""
    return reader_service.get_page_text_layer(doc_id, page_number)


@router.post("/search")
def search_in_reader(request: ReaderSearchRequest) -> dict[str, Any]:
    """全文搜索并返回页码与精确高亮定位坐标。"""
    return reader_service.search_in_reader(request)


@router.post("/annotate", response_model=OperationResult)
def save_annotations(request: SaveAnnotationsRequest) -> OperationResult:
    """保存阅读器中绘制的高亮、画笔、框选、箭头与文字批注到 PDF。"""
    return reader_service.save_annotations(request)


@router.post("/rotate-page", response_model=OperationResult)
def rotate_page(request: RotatePageRequest) -> OperationResult:
    """快捷旋转指定页面方向。"""
    return reader_service.rotate_page(request)
