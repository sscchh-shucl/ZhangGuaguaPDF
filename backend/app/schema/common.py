"""
通用文档信息、处理结果与系统信息 Schema。
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class DocumentInfo(BaseModel):
    """前端展示用的文档基础元数据。"""

    id: str
    filename: str
    mediaType: str
    sizeBytes: int
    pageCount: int
    isPdf: bool
    isOutput: bool
    sourceDocId: str | None = None
    operation: str
    summary: str = ""
    createdAt: str
    downloadUrl: str
    metadata: dict[str, Any] = Field(default_factory=dict)


class OperationResult(BaseModel):
    """统一的任务处理返回结构，包含产出文档和额外统计信息。"""

    success: bool = True
    message: str
    document: DocumentInfo | None = None
    extra: dict[str, Any] = Field(default_factory=dict)


class FontOption(BaseModel):
    """本机可用中文字体项。"""

    key: str
    label: str
    fileName: str


class HealthResponse(BaseModel):
    """系统健康状态与本机能力快照。"""

    status: str
    appName: str
    version: str
    availableFonts: list[FontOption]
    ocrEngineReady: bool
