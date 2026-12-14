"""
专业 PDF 阅读与交互式批注模块 Schema。
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class OpenLocalPdfRequest(BaseModel):
    """桌面原生客户端通过本地绝对路径直接打开 PDF 文档请求。"""

    filePath: str = Field(..., min_length=3, max_length=500)


class PageDimension(BaseModel):
    """单页几何尺寸（PDF 点单位）。"""

    page: int
    width: float
    height: float
    rotation: int = 0


class ReaderDocumentMeta(BaseModel):
    """阅读器初始化所需全量页面尺寸与书签目录树。"""

    docId: str
    filename: str
    pageCount: int
    pages: list[PageDimension]
    bookmarks: list[dict[str, int | str]]


class ReaderSearchRequest(BaseModel):
    """阅读器全文高亮搜索请求。"""

    docId: str
    query: str = Field(..., min_length=1, max_length=200)
    caseSensitive: bool = False


class AnnotationItem(BaseModel):
    """单条交互式可视化批注数据（坐标统一采用 0~1 页面归一化比例，适配任意缩放倍率）。"""

    type: Literal["highlight", "underline", "rect", "arrow", "ink", "text"]
    page: int = Field(..., ge=1)
    colorHex: str = Field(default="#FACC15", pattern=r"^#[0-9A-Fa-f]{6}$")
    opacity: float = Field(default=0.45, ge=0.1, le=1.0)
    strokeWidth: float = Field(default=2.0, ge=0.5, le=12.0)
    # 矩形类标注使用 [x0, y0, x1, y1]（0~1 比例）
    rect: list[float] | None = None
    # 箭头或手绘涂鸦使用归一化点序列 [[x, y], ...]
    points: list[list[float]] | None = None
    # 文字批注内容与字号
    text: str | None = Field(default=None, max_length=500)
    fontSize: float = Field(default=13.0, ge=8.0, le=48.0)


class SaveAnnotationsRequest(BaseModel):
    """批量将阅读器绘制的批注永久写入 PDF。"""

    docId: str
    annotations: list[AnnotationItem] = Field(..., min_length=1, max_length=500)
    fontKey: str = "yahei"


class RotatePageRequest(BaseModel):
    """阅读时快捷旋转单页或指定页码。"""

    docId: str
    page: int = Field(..., ge=1)
    angle: Literal[90, 180, 270] = 90
