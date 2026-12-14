"""
智能表单域自动检测、填写、扁平化与数据导出 Schema。
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class DetectedFormField(BaseModel):
    """自动检测出或已存在的单个表单字段描述。"""

    name: str = Field(..., min_length=1, max_length=80)
    label: str = ""
    fieldType: Literal["text", "checkbox"] = "text"
    page: int = Field(..., ge=1)
    rect: list[float] = Field(..., min_length=4, max_length=4, description="[x0, y0, x1, y1] PDF 点坐标")
    value: str | bool = ""


class DetectFormsRequest(BaseModel):
    """自动检测 PDF 中潜在可填表单区域（下划线、空心勾选框等）。"""

    docId: str
    pageRange: str | None = None
    minLineWidth: float = Field(default=45.0, ge=18.0, le=300.0)


class ApplyFormFieldsRequest(BaseModel):
    """将检测/编辑后的表单域批量写入 PDF 生成可填 AcroForm。"""

    docId: str
    fields: list[DetectedFormField]
    clearExisting: bool = False


class FillFormRequest(BaseModel):
    """向已有 AcroForm 表单写入值并可选扁平化锁定。"""

    docId: str
    values: dict[str, str | bool]
    flatten: bool = False
    fontKey: str = "yahei"
