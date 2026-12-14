"""
文档与任务领域模型定义。
用于仓储层与业务层之间传递结构化实体，与 API Schema 解耦。
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Any


@dataclass
class StoredDocument:
    """本地工作区中托管的单个文档实体（包括上传原件与各类处理产出）。"""

    id: str
    filename: str
    stored_path: str
    media_type: str
    size_bytes: int
    page_count: int = 0
    is_pdf: bool = True
    is_output: bool = False
    source_doc_id: str | None = None
    operation: str = "upload"
    summary: str = ""
    created_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        """转换为可序列化字典，便于写入本地索引文件。"""
        return asdict(self)

    @classmethod
    def from_dict(cls, payload: dict[str, Any]) -> StoredDocument:
        """从持久化字典还原文档实体。"""
        return cls(
            id=str(payload["id"]),
            filename=str(payload["filename"]),
            stored_path=str(payload["stored_path"]),
            media_type=str(payload.get("media_type", "application/pdf")),
            size_bytes=int(payload.get("size_bytes", 0)),
            page_count=int(payload.get("page_count", 0)),
            is_pdf=bool(payload.get("is_pdf", True)),
            is_output=bool(payload.get("is_output", False)),
            source_doc_id=payload.get("source_doc_id"),
            operation=str(payload.get("operation", "upload")),
            summary=str(payload.get("summary", "")),
            created_at=str(payload.get("created_at", "")),
            metadata=dict(payload.get("metadata", {})),
        )
