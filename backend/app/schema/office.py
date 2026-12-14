"""
中文办公增强模块 Schema（骑缝章、防乱码中文水印、电子印章、智能目录书签）。
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class GenerateSealRequest(BaseModel):
    """在线生成标准中文圆形电子公章/个人章参数。"""

    companyName: str = Field(..., min_length=2, max_length=28)
    centerText: str = Field(default="专用章", max_length=12)
    bottomCode: str = Field(default="", max_length=20)
    colorHex: str = Field(default="#D92121", pattern=r"^#[0-9A-Fa-f]{6}$")
    sizePx: int = Field(default=420, ge=200, le=800)
    fontKey: str = "simsun"


class WatermarkRequest(BaseModel):
    """中文防乱码水印参数。"""

    docId: str
    text: str = Field(..., min_length=1, max_length=80)
    fontKey: str = "yahei"
    fontSize: float = Field(default=32.0, ge=8.0, le=120.0)
    colorHex: str = Field(default="#64748B", pattern=r"^#[0-9A-Fa-f]{6}$")
    opacity: float = Field(default=0.22, ge=0.05, le=1.0)
    angle: float = Field(default=35.0, ge=-180.0, le=180.0)
    layout: Literal["tile", "center"] = "tile"
    spacingX: float = Field(default=220.0, ge=80.0, le=600.0)
    spacingY: float = Field(default=160.0, ge=60.0, le=500.0)
    pageRange: str | None = None


class BookmarkItem(BaseModel):
    """单条 PDF 书签大纲节点。"""

    level: int = Field(..., ge=1, le=6)
    title: str = Field(..., min_length=1, max_length=200)
    page: int = Field(..., ge=1)


class AutoBookmarkRequest(BaseModel):
    """自动识别中文标题生成目录树参数。"""

    docId: str
    maxLevel: int = Field(default=3, ge=1, le=4)
    applyImmediately: bool = False


class SaveBookmarksRequest(BaseModel):
    """将用户微调后的目录树写入 PDF 参数。"""

    docId: str
    bookmarks: list[BookmarkItem]
