"""
OCR 识别与高保真格式转换模块 Schema。
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class OcrRequest(BaseModel):
    """高精度中文 OCR 请求参数。"""

    docId: str
    mode: Literal["searchable_pdf", "markdown", "txt"] = "searchable_pdf"
    dpi: int = Field(default=200, ge=120, le=350)
    pageRange: str | None = None
    skipExistingText: bool = Field(
        default=False,
        description="是否跳过已包含足够可选文字的页面以加快处理速度",
    )
    fontKey: str = "yahei"


class PdfToWordRequest(BaseModel):
    """PDF 转 Word (.docx) 请求参数。"""

    docId: str
    strategy: Literal["auto", "direct", "ocr_docx"] = Field(
        default="auto",
        description="auto=自动检测是否为扫描件；direct=高保真直接排版解析；ocr_docx=OCR识别后生成Word",
    )
    pageRange: str | None = None
    dpi: int = Field(default=200, ge=150, le=300)


class CleanupRebuildRequest(BaseModel):
    """PDF 深度清理与结构重构请求参数。"""

    docId: str
    removeMetadata: bool = True
    removeJavaScript: bool = True
    removeAnnotations: bool = False
    linearize: bool = False
