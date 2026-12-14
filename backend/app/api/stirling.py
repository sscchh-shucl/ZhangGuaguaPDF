"""
本机 Stirling-PDF 探测与互补联动路由。
"""

from __future__ import annotations

from fastapi import APIRouter, Query

from app.schema.common import OperationResult
from app.schema.stirling import (
    StirlingEncryptRequest,
    StirlingMergeRequest,
    StirlingStatusResponse,
)
from app.service.stirling_service import stirling_service

router = APIRouter(prefix="/api/stirling", tags=["stirling"])


@router.get("/status", response_model=StirlingStatusResponse)
def get_stirling_status(url: str | None = Query(default=None)) -> StirlingStatusResponse:
    """探测本地 Stirling-PDF 安装状态与运行服务可达性。"""
    return stirling_service.inspect_status(custom_url=url)


@router.post("/merge", response_model=OperationResult)
def merge_pdfs(request: StirlingMergeRequest) -> OperationResult:
    """合并工作区内多个 PDF 文档（支持 Stirling-PDF 联动与本地自动降级）。"""
    return stirling_service.merge_pdfs(request)


@router.post("/encrypt", response_model=OperationResult)
def encrypt_pdf(request: StirlingEncryptRequest) -> OperationResult:
    """对 PDF 施加 AES-256 密码保护。"""
    return stirling_service.encrypt_pdf(request)
