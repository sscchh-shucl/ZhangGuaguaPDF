"""
输入安全与文件边界校验工具。
遵循安全原则：所有外部上传文件、文件名、页码范围与文件路径均不可信，必须在 service 层严格校验。
"""

from __future__ import annotations

import re
from pathlib import Path

PDF_MAGIC_PREFIX = b"%PDF-"
ALLOWED_IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
DOCUMENT_ID_PATTERN = re.compile(r"^[a-f0-9]{12,32}$")
INVALID_FILENAME_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


class ValidationError(ValueError):
    """业务参数与文件安全校验异常，对应 HTTP 400。"""


class ResourceNotFoundError(FileNotFoundError):
    """目标文档或资源不存在，对应 HTTP 404。"""


def sanitize_filename(raw_name: str, default_ext: str = ".pdf") -> str:
    """
    清洗上传文件名，移除路径分隔符与非法字符，防止路径穿越攻击。
    """
    base = Path(raw_name or f"document{default_ext}").name
    cleaned = INVALID_FILENAME_CHARS.sub("_", base).strip(" .")
    if not cleaned:
        cleaned = f"document{default_ext}"
    if len(cleaned) > 120:
        stem = Path(cleaned).stem[:90]
        suffix = Path(cleaned).suffix or default_ext
        cleaned = f"{stem}{suffix}"
    return cleaned


def validate_document_id(doc_id: str) -> str:
    """
    严格限制文档 ID 仅允许小写十六进制字符，防止拼接路径时出现目录穿越。
    """
    if not doc_id or not DOCUMENT_ID_PATTERN.match(doc_id):
        raise ValidationError("Invalid document id format")
    return doc_id


def ensure_within_directory(target_path: Path, allowed_root: Path) -> Path:
    """
    校验解析后的最终路径严格位于允许的根目录之下。
    """
    resolved_target = target_path.resolve()
    resolved_root = allowed_root.resolve()
    try:
        resolved_target.relative_to(resolved_root)
    except ValueError as exc:
        raise ValidationError("Access outside workspace directory is forbidden") from exc
    return resolved_target


def validate_pdf_bytes(data: bytes, max_size_bytes: int) -> None:
    """
    校验上传字节流的大小上限与 PDF 文件魔数，防止上传伪造或超大文件导致 OOM。
    """
    if not data:
        raise ValidationError("Uploaded file is empty")
    if len(data) > max_size_bytes:
        max_mb = max_size_bytes // (1024 * 1024)
        raise ValidationError(f"File exceeds maximum allowed size of {max_mb} MB")
    # 某些工具生成的 PDF 头部前可能带 UTF-8 BOM 或少量空行，检查前 1024 字节内是否含 %PDF-
    if PDF_MAGIC_PREFIX not in data[:1024]:
        raise ValidationError("Uploaded file is not a valid PDF document")


def validate_image_upload(filename: str, data: bytes, max_size_bytes: int = 25 * 1024 * 1024) -> str:
    """
    校验印章/替换图片的扩展名与大小上限。
    """
    if not data:
        raise ValidationError("Uploaded image is empty")
    if len(data) > max_size_bytes:
        raise ValidationError("Uploaded image exceeds 25 MB limit")
    suffix = Path(filename or "").suffix.lower()
    if suffix not in ALLOWED_IMAGE_SUFFIXES:
        raise ValidationError(f"Unsupported image format: {suffix}")
    return suffix


def parse_page_range(page_range: str | None, total_pages: int) -> list[int]:
    """
    将用户输入的 1-based 页码字符串（如 '1-3,5,8-10'）解析为去重排序后的 0-based 页码索引列表。
    当输入为空或 'all' 时返回全部页面索引。
    """
    if total_pages <= 0:
        raise ValidationError("Document has no pages")
    if not page_range or page_range.strip().lower() in {"", "all", "*"}:
        return list(range(total_pages))

    indices: set[int] = set()
    parts = [p.strip() for p in page_range.replace("，", ",").split(",") if p.strip()]
    if not parts:
        return list(range(total_pages))

    for part in parts:
        if "-" in part:
            bounds = part.split("-", maxsplit=1)
            try:
                start = int(bounds[0].strip())
                end = int(bounds[1].strip())
            except ValueError as exc:
                raise ValidationError(f"Invalid page range segment: {part}") from exc
            if start < 1 or end > total_pages or start > end:
                raise ValidationError(f"Page range out of bounds (1-{total_pages}): {part}")
            for page_num in range(start, end + 1):
                indices.add(page_num - 1)
        else:
            try:
                page_num = int(part)
            except ValueError as exc:
                raise ValidationError(f"Invalid page number: {part}") from exc
            if page_num < 1 or page_num > total_pages:
                raise ValidationError(f"Page number out of bounds (1-{total_pages}): {page_num}")
            indices.add(page_num - 1)

    return sorted(indices)
