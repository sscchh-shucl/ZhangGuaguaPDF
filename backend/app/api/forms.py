"""
智能表单域自动检测、创建、填写与导出路由。
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Query

from app.schema.common import OperationResult
from app.schema.forms import ApplyFormFieldsRequest, DetectFormsRequest, FillFormRequest
from app.service.form_service import form_service

router = APIRouter(prefix="/api/forms", tags=["forms"])


@router.post("/detect", response_model=OperationResult)
def detect_forms(request: DetectFormsRequest) -> OperationResult:
    """自动检测 PDF 中的潜在表单填写区域与勾选框。"""
    return form_service.detect_form_fields(request)


@router.post("/apply", response_model=OperationResult)
def apply_forms(request: ApplyFormFieldsRequest) -> OperationResult:
    """将检测或编辑后的字段写入 PDF 生成标准可填 AcroForm。"""
    return form_service.apply_form_fields(request)


@router.get("/{doc_id}/fields")
def list_form_fields(doc_id: str) -> dict[str, list[dict[str, Any]]]:
    """列出 PDF 中已有的全部表单字段与当前值。"""
    return {"fields": form_service.list_existing_fields(doc_id)}


@router.post("/fill", response_model=OperationResult)
def fill_form(request: FillFormRequest) -> OperationResult:
    """填写表单并可选扁平化锁定防篡改。"""
    return form_service.fill_form(request)


@router.post("/{doc_id}/export", response_model=OperationResult)
def export_form(
    doc_id: str,
    fmt: str = Query(default="json", pattern="^(json|csv)$"),
) -> OperationResult:
    """将表单数据导出为 JSON 或 CSV 文件。"""
    return form_service.export_form_data(doc_id, fmt=fmt)
