"""
本地工作区文档仓储层（Repository）。
职责：统一管理上传原件、处理产出文件以及索引元数据（index.json）的读写，
禁止在 api 层直接读写本地磁盘或解析文件路径。
"""

from __future__ import annotations

import json
import logging
import threading
import uuid
from pathlib import Path
from typing import Any

from app.core.config import SETTINGS, AppSettings
from app.core.security import (
    ResourceNotFoundError,
    ensure_within_directory,
    sanitize_filename,
    validate_document_id,
)
from app.model.document import StoredDocument

logger = logging.getLogger(__name__)


class DocumentRepository:
    """线程安全的本地文档仓储，使用 JSON 索引持久化文档记录。"""

    def __init__(self, settings: AppSettings = SETTINGS) -> None:
        self._settings = settings
        self._index_path = settings.workspace_dir / "index.json"
        self._lock = threading.RLock()
        self._ensure_initialized()

    def _ensure_initialized(self) -> None:
        """确保工作目录与索引文件已初始化。"""
        self._settings.uploads_dir.mkdir(parents=True, exist_ok=True)
        self._settings.outputs_dir.mkdir(parents=True, exist_ok=True)
        if not self._index_path.exists():
            self._write_index({})

    def _read_index(self) -> dict[str, dict[str, Any]]:
        """读取并解析本地索引文件，损坏时自动容错重建空索引。"""
        if not self._index_path.exists():
            return {}
        try:
            raw = self._index_path.read_text(encoding="utf-8")
            data = json.loads(raw) if raw.strip() else {}
            return data if isinstance(data, dict) else {}
        except (OSError, json.JSONDecodeError) as exc:
            logger.warning("Failed to read workspace index, resetting: %s", exc)
            return {}

    def _write_index(self, data: dict[str, dict[str, Any]]) -> None:
        """以临时文件原子替换方式落盘索引，避免并发或异常退出造成半写入。"""
        tmp_path = self._index_path.with_suffix(".json.tmp")
        tmp_path.write_text(
            json.dumps(data, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        tmp_path.replace(self._index_path)

    def create_file_path(self, filename: str, is_output: bool) -> tuple[str, Path, str]:
        """
        生成唯一文档 ID 与受控磁盘落盘路径，防止重名覆盖与目录穿越。
        """
        doc_id = uuid.uuid4().hex[:16]
        safe_name = sanitize_filename(filename)
        suffix = Path(safe_name).suffix or ".bin"
        target_dir = self._settings.outputs_dir if is_output else self._settings.uploads_dir
        target_path = ensure_within_directory(target_dir / f"{doc_id}{suffix}", target_dir)
        return doc_id, target_path, safe_name

    def save_document(self, doc: StoredDocument) -> StoredDocument:
        """保存或更新文档记录到索引。"""
        with self._lock:
            index = self._read_index()
            index[doc.id] = doc.to_dict()
            self._write_index(index)
            return doc

    def get_document(self, doc_id: str) -> StoredDocument:
        """
        按文档 ID 获取元数据并校验底层文件依然存在。
        """
        safe_id = validate_document_id(doc_id)
        with self._lock:
            index = self._read_index()
            item = index.get(safe_id)
            if not item:
                raise ResourceNotFoundError(f"Document not found: {safe_id}")
            doc = StoredDocument.from_dict(item)
            file_path = ensure_within_directory(Path(doc.stored_path), self._settings.workspace_dir)
            if not file_path.is_file():
                raise ResourceNotFoundError(f"Stored file missing on disk: {safe_id}")
            return doc

    def list_documents(self, limit: int = 50) -> list[StoredDocument]:
        """按创建时间倒序返回当前工作区所有有效文档。"""
        with self._lock:
            index = self._read_index()
            docs: list[StoredDocument] = []
            stale_ids: list[str] = []
            for doc_id, payload in index.items():
                doc = StoredDocument.from_dict(payload)
                if Path(doc.stored_path).is_file():
                    docs.append(doc)
                else:
                    stale_ids.append(doc_id)
            if stale_ids:
                for sid in stale_ids:
                    index.pop(sid, None)
                self._write_index(index)
            docs.sort(key=lambda d: d.created_at, reverse=True)
            return docs[:limit]

    def delete_document(self, doc_id: str) -> None:
        """删除文档索引记录及磁盘对应文件。"""
        safe_id = validate_document_id(doc_id)
        with self._lock:
            index = self._read_index()
            item = index.pop(safe_id, None)
            if not item:
                raise ResourceNotFoundError(f"Document not found: {safe_id}")
            file_path = ensure_within_directory(Path(item["stored_path"]), self._settings.workspace_dir)
            if file_path.is_file():
                file_path.unlink()
            self._write_index(index)

    def clear_workspace(self) -> int:
        """清空工作区历史文档，返回清理数量。"""
        with self._lock:
            index = self._read_index()
            count = 0
            for item in index.values():
                try:
                    file_path = ensure_within_directory(
                        Path(item["stored_path"]), self._settings.workspace_dir
                    )
                    if file_path.is_file():
                        file_path.unlink()
                        count += 1
                except (OSError, ValueError) as exc:
                    logger.warning("Skip deleting file during workspace cleanup: %s", exc)
            self._write_index({})
            return count


document_repository = DocumentRepository()
