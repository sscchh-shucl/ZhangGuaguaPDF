"""
Acrobat 风格「组织页面」与「页眉页脚/页码」模块 Schema。
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class PagePlanItem(BaseModel):
    """组织页面提交的单页编排计划（来自原文档某页或插入空白页）。"""

    sourcePage: int | None = Field(default=None, ge=1, description="原文档 1-based 页码；为空表示插入新空白页")
    rotateDelta: Literal[0, 90, 180, 270] = 0
    blankWidth: float = Field(default=595.28, ge=100.0, le=2000.0)
    blankHeight: float = Field(default=841.89, ge=100.0, le=2000.0)


class OrganizePagesRequest(BaseModel):
    """按用户拖拽排序、旋转、删除与插入空白页后的最终页面清单重建 PDF。"""

    docId: str
    plan: list[PagePlanItem] = Field(..., min_length=1, max_length=2000)


class ExtractPagesRequest(BaseModel):
    """将选定页码提取另存为独立新 PDF。"""

    docId: str
    pages: list[int] = Field(..., min_length=1, max_length=2000)
    outputName: str | None = None


class SplitPdfRequest(BaseModel):
    """拆分 PDF 文档并打包为 ZIP。"""

    docId: str
    mode: Literal["every_n", "ranges", "single"] = "every_n"
    pagesPerChunk: int = Field(default=1, ge=1, le=500)
    rangesText: str | None = Field(default=None, description="mode=ranges 时有效，如 '1-3; 4-6; 7-10'")


class InsertPdfRequest(BaseModel):
    """将另一份已打开的 PDF 插入到当前文档的指定位置。"""

    docId: str
    insertDocId: str
    afterPage: int = Field(default=0, ge=0, description="0 表示插在最前面，N 表示插在第 N 页之后")


class HeaderFooterRequest(BaseModel):
    """添加中文字体页眉、页脚与自动页码（支持 {page} / {total} / {date} 占位符）。"""

    docId: str
    headerLeft: str = ""
    headerCenter: str = ""
    headerRight: str = ""
    footerLeft: str = ""
    footerCenter: str = "第 {page} 页 / 共 {total} 页"
    footerRight: str = ""
    fontKey: str = "yahei"
    fontSize: float = Field(default=10.0, ge=6.0, le=28.0)
    colorHex: str = Field(default="#475569", pattern=r"^#[0-9A-Fa-f]{6}$")
    marginMm: float = Field(default=12.0, ge=4.0, le=40.0)
    startNumber: int = Field(default=1, ge=1, le=9999)
    skipFirstPage: bool = False
    pageRange: str | None = None
