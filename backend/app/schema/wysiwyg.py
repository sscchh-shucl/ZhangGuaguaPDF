"""
所见即所得「编辑 PDF」、点击填字/手写签名与可视化「密文涂黑 (Redact)」模块 Schema。
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class TextFormat(BaseModel):
    fontSize: float = Field(default=12, ge=1, le=288)
    colorHex: str = Field(default="#0F172A", pattern=r"^#[0-9A-Fa-f]{6}$")
    fontKey: str = Field(default="yahei", pattern=r"^[a-zA-Z0-9_-]{1,40}$")
    bold: bool = False
    italic: bool = False
    underline: bool = False
    strike: bool = False
    align: Literal["left", "center", "right"] = "left"
    lineHeight: float = Field(default=1.25, ge=0.8, le=3)
    spacing: float = Field(default=0, ge=-3, le=30)
    firstIndent: float = Field(default=0, ge=0, le=1000)
    baseline: float | None = Field(default=None, ge=0, le=2)


class EditableTextEdit(TextFormat):
    """原地修改或删除 PDF 已有文本块（留空 newText 即删除该文本块）。"""
    id: str = ""
    joinedIds: list[str] = Field(default_factory=list, max_length=1500)
    rect: list[float] | None = Field(default=None, min_length=4, max_length=4)

    page: int = Field(..., ge=1)
    originalRect: list[float] = Field(..., min_length=4, max_length=4, description="归一化 [x0, y0, x1, y1]")
    originalRects: list[tuple[float, float, float, float]] = Field(default_factory=list, max_length=1500)
    newText: str = Field(default="", max_length=40000)


class AddedTextBox(TextFormat):
    """在页面任意空白处新增文本框或「点击填字」内容。"""

    page: int = Field(..., ge=1)
    rect: list[float] = Field(..., min_length=4, max_length=4, description="归一化 [x0, y0, x1, y1]")
    text: str = Field(..., min_length=1, max_length=40000)


class AddedImageOverlay(BaseModel):
    """在页面任意位置叠加图片或手写电子签名（Data URL PNG）。"""

    page: int = Field(..., ge=1)
    rect: list[float] = Field(..., min_length=4, max_length=4, description="归一化 [x0, y0, x1, y1]")
    imageDataUrl: str | None = Field(default=None, min_length=20)
    sourceRect: list[float] | None = Field(default=None, min_length=4, max_length=4)
    rotation: Literal[0, 90, 180, 270] = 0
    stretch: bool = False
    opacity: float = Field(default=1.0, ge=0.1, le=1.0)


class DeletedImageTarget(BaseModel):
    """删除页面中指定位置的原有内嵌图片。"""

    page: int = Field(..., ge=1)
    rect: list[float] = Field(..., min_length=4, max_length=4, description="归一化 [x0, y0, x1, y1]")


class ApplyWysiwygEditsRequest(BaseModel):
    """批量提交所见即所得编辑 PDF 与填写签名的全部可视化修改。"""

    docId: str
    flow: bool = False
    textEdits: list[EditableTextEdit] = Field(default_factory=list)
    addedTexts: list[AddedTextBox] = Field(default_factory=list)
    addedImages: list[AddedImageOverlay] = Field(default_factory=list)
    deletedImages: list[DeletedImageTarget] = Field(default_factory=list)


class CleanPageRequest(BaseModel):
    scale: float = Field(ge=0.5, le=2.6)
    text: list[tuple[float, float, float, float]] = Field(default_factory=list)
    images: list[tuple[float, float, float, float]] = Field(default_factory=list)


class RedactBoxItem(BaseModel):
    """手动在页面框选的永久涂黑区域。"""

    page: int = Field(..., ge=1)
    rect: list[float] = Field(..., min_length=4, max_length=4, description="归一化 [x0, y0, x1, y1]")
    overlayText: str = Field(default="", max_length=40)


class ApplyRedactionRequest(BaseModel):
    """可视化密文涂黑请求：支持手动框选 + 关键词/内置隐私正则（手机号/身份证/邮箱）一键彻底脱敏。"""

    docId: str
    boxes: list[RedactBoxItem] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=list)
    presets: list[Literal["cn_phone", "cn_idcard", "email", "bank_card"]] = Field(default_factory=list)
    fillColorHex: str = Field(default="#000000", pattern=r"^#[0-9A-Fa-f]{6}$")
    redactImagePixels: bool = True
