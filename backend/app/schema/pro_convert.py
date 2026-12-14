"""
全能格式互转（多图合 PDF、PDF 转高清图、表格提取转 Excel）、PDF 视觉与文本对比、文档属性与解密 Schema。
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class PdfToImagesRequest(BaseModel):
    """PDF 逐页转高清图片打包 ZIP 请求。"""

    docId: str
    imageFormat: Literal["png", "jpg"] = "png"
    dpi: int = Field(default=200, ge=96, le=350)
    pageRange: str | None = None


class ExtractTablesRequest(BaseModel):
    """PDF 表格自动识别并导出标准 Excel (.xlsx) 或 CSV 请求。"""

    docId: str
    outputFormat: Literal["xlsx", "csv"] = "xlsx"
    pageRange: str | None = None


class ComparePdfsRequest(BaseModel):
    """两份 PDF 视觉像素 + 文本逐页对比请求。"""

    leftDocId: str
    rightDocId: str
    dpi: int = Field(default=110, ge=72, le=180)


class DocumentPropertiesUpdate(BaseModel):
    """读取/更新 PDF 文档属性元数据请求。"""

    docId: str
    title: str = Field(default="", max_length=200)
    author: str = Field(default="", max_length=120)
    subject: str = Field(default="", max_length=200)
    keywords: str = Field(default="", max_length=300)


class DecryptPdfRequest(BaseModel):
    """输入密码解除加密 PDF 保护并输出无密码版。"""

    password: str = Field(..., min_length=1, max_length=128)
