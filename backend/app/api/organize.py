"""
组织页面（拖拽重排/旋转/删页/插入/提取/拆分）与页眉页脚路由。
"""

from __future__ import annotations

from fastapi import APIRouter

from app.schema.common import OperationResult
from app.schema.organize import (
    ExtractPagesRequest,
    HeaderFooterRequest,
    InsertPdfRequest,
    OrganizePagesRequest,
    SplitPdfRequest,
)
from app.service.organize_service import organize_service

router = APIRouter(prefix="/api/organize", tags=["organize"])


@router.post("/apply", response_model=OperationResult)
def organize_pages(request: OrganizePagesRequest) -> OperationResult:
    """按可视化拖拽编排计划重建 PDF。"""
    return organize_service.organize_pages(request)


@router.post("/extract", response_model=OperationResult)
def extract_pages(request: ExtractPagesRequest) -> OperationResult:
    """提取选定页面为独立新 PDF。"""
    return organize_service.extract_pages(request)


@router.post("/split", response_model=OperationResult)
def split_pdf(request: SplitPdfRequest) -> OperationResult:
    """按每 N 页、单页或自定义范围拆分 PDF。"""
    return organize_service.split_pdf(request)


@router.post("/insert", response_model=OperationResult)
def insert_pdf(request: InsertPdfRequest) -> OperationResult:
    """在指定页码位置插入另一份 PDF。"""
    return organize_service.insert_pdf(request)


@router.post("/header-footer", response_model=OperationResult)
def add_header_footer(request: HeaderFooterRequest) -> OperationResult:
    """添加中文字体页眉、页脚与自动页码。"""
    return organize_service.add_header_footer(request)
