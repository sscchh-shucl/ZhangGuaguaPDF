"""
所见即所得编辑 PDF 与可视化永久密文涂黑路由。
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Response
from app.schema.wysiwyg import CleanPageRequest

from app.schema.common import OperationResult
from app.schema.wysiwyg import ApplyRedactionRequest, ApplyWysiwygEditsRequest
from app.service.wysiwyg_service import wysiwyg_service

router = APIRouter(prefix="/api/wysiwyg", tags=["wysiwyg"])


@router.get("/{doc_id}/page/{page_number}/blocks")
def get_editable_blocks(doc_id: str, page_number: int) -> dict[str, Any]:
    """获取单页全部可编辑文本块与图片坐标框，支撑所见即所得点击修改。"""
    return wysiwyg_service.get_editable_blocks(doc_id, page_number)


@router.post("/{doc_id}/page/{page_number}/background")
def edit_background(doc_id: str, page_number: int, request: CleanPageRequest):
    return Response(wysiwyg_service.preview(doc_id, page_number, request), media_type="image/png")


@router.get("/{doc_id}/page/{page_number}/image")
def edit_image(doc_id: str, page_number: int, x0: float, y0: float, x1: float, y1: float):
    return Response(wysiwyg_service.preview(doc_id, page_number, box=[x0, y0, x1, y1]), media_type="image/png")


@router.post("/flow")
def preview_flow(request: ApplyWysiwygEditsRequest):
    return wysiwyg_service.flow(request)


@router.post("/apply", response_model=OperationResult)
def apply_wysiwyg_edits(request: ApplyWysiwygEditsRequest) -> OperationResult:
    """批量保存页面上的原地文字修改、新增文本框、点击填字、手写签名与图片编辑。"""
    return wysiwyg_service.apply_wysiwyg_edits(request)


@router.post("/redact", response_model=OperationResult)
def apply_redaction(request: ApplyRedactionRequest) -> OperationResult:
    """执行永久物理密文涂黑（支持手动框选 + 关键词 + 手机号/身份证/邮箱一键脱敏）。"""
    return wysiwyg_service.apply_visual_redactions(request)
