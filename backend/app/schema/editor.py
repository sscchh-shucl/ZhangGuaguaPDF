"""
文字局部替换、图片提取替换、统一页面尺寸、去白边与深度压缩 Schema。
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class TextSearchRequest(BaseModel):
    """文字查找预览参数。"""

    docId: str
    query: str = Field(..., min_length=1, max_length=200)
    caseSensitive: bool = False
    pageRange: str | None = None


class TextReplaceRequest(BaseModel):
    """局部文字查找与中文字体回填替换参数。"""

    docId: str
    searchText: str = Field(..., min_length=1, max_length=200)
    replaceText: str = Field(..., max_length=300)
    caseSensitive: bool = False
    fontKey: str = "yahei"
    textColorHex: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    pageRange: str | None = None


class StandardizePagesRequest(BaseModel):
    """统一页面尺寸参数（适合合并后的混杂扫描件一键规范为 A4）。"""

    docId: str
    preset: Literal["A4", "A3", "Letter", "Legal"] = "A4"
    orientation: Literal["portrait", "landscape", "auto"] = "portrait"
    marginMm: float = Field(default=6.0, ge=0.0, le=40.0)
    pageRange: str | None = None


class CropMarginsRequest(BaseModel):
    """智能自动去白边参数。"""

    docId: str
    paddingMm: float = Field(default=4.0, ge=0.0, le=30.0)
    whiteThreshold: int = Field(default=245, ge=180, le=254)
    pageRange: str | None = None


class CompressPdfRequest(BaseModel):
    """多档位深度压缩参数。"""

    docId: str
    level: Literal["lossless", "balanced", "strong"] = "balanced"
    grayscale: bool = False
    targetDpi: int | None = Field(default=None, ge=72, le=300)
    jpegQuality: int | None = Field(default=None, ge=30, le=95)
