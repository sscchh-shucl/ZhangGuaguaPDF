"""
应用全局配置与日志初始化。
"""

from __future__ import annotations

import logging
import os
import sys
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class AppSettings:
    """应用运行配置（全部支持通过环境变量覆盖，避免硬编码路径和敏感项）。"""

    app_name: str
    version: str
    workspace_dir: Path
    uploads_dir: Path
    outputs_dir: Path
    logs_dir: Path
    max_upload_size_bytes: int
    max_pdf_pages: int
    default_stirling_url: str
    cors_origins: tuple[str, ...]
    log_level: str


def is_frozen_app() -> bool:
    """判断当前是否运行在 PyInstaller 打包后的独立可执行环境中。"""
    return bool(getattr(sys, "frozen", False))


def get_runtime_bundle_root() -> Path:
    """返回资源根目录：打包态返回 _MEIPASS，源码态返回项目根目录。"""
    if is_frozen_app():
        return Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent)).resolve()
    return Path(__file__).resolve().parents[3]


def load_settings() -> AppSettings:
    """
    从环境变量加载应用配置并确保本地工作目录存在。
    打包安装后默认将工作区放到 %LOCALAPPDATA%/PDF Studio Pro，
    避免安装到 C:/Program Files 时因普通用户无写权限导致报错。
    """
    workspace_raw = os.getenv("PDF_STUDIO_WORKSPACE_DIR")
    if workspace_raw:
        workspace_dir = Path(workspace_raw).resolve()
        logs_dir = workspace_dir / "logs"
    elif is_frozen_app():
        local_app_data = os.getenv("LOCALAPPDATA") or str(Path.home())
        app_data_root = (Path(local_app_data) / "PDF Studio Pro").resolve()
        workspace_dir = app_data_root / "workspace"
        logs_dir = app_data_root / "logs"
    else:
        backend_root = Path(__file__).resolve().parents[2]
        workspace_dir = (backend_root / "workspace").resolve()
        logs_dir = workspace_dir / "logs"

    uploads_dir = workspace_dir / "uploads"
    outputs_dir = workspace_dir / "outputs"

    uploads_dir.mkdir(parents=True, exist_ok=True)
    outputs_dir.mkdir(parents=True, exist_ok=True)
    logs_dir.mkdir(parents=True, exist_ok=True)

    max_mb = int(os.getenv("PDF_STUDIO_MAX_UPLOAD_MB", "150"))
    max_pages = int(os.getenv("PDF_STUDIO_MAX_PAGES", "1000"))
    stirling_url = os.getenv("STIRLING_PDF_URL", "http://127.0.0.1:8080").rstrip("/")
    cors_raw = os.getenv(
        "PDF_STUDIO_CORS_ORIGINS",
        "http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:8765,http://localhost:8765",
    )
    cors_origins = tuple(item.strip() for item in cors_raw.split(",") if item.strip())
    log_level = os.getenv("PDF_STUDIO_LOG_LEVEL", "INFO").upper()

    return AppSettings(
        app_name="张瓜瓜PDF",
        version="2.3.1",
        workspace_dir=workspace_dir,
        uploads_dir=uploads_dir,
        outputs_dir=outputs_dir,
        logs_dir=logs_dir,
        max_upload_size_bytes=max_mb * 1024 * 1024,
        max_pdf_pages=max_pages,
        default_stirling_url=stirling_url,
        cors_origins=cors_origins,
        log_level=log_level,
    )


def configure_logging(level_name: str) -> None:
    """
    统一初始化日志格式与级别，禁止使用 print 输出运行信息。
    在无控制台窗口（PyInstaller windowed）模式下自动改为写入本地日志文件，
    防止 sys.stdout/stderr 为 None 时出现异常。
    """
    level = getattr(logging, level_name, logging.INFO)
    handlers: list[logging.Handler] = []
    if sys.stderr is not None:
        handlers.append(logging.StreamHandler(sys.stderr))
    log_file = SETTINGS.logs_dir / "pdf-studio-pro.log"
    try:
        handlers.append(logging.FileHandler(log_file, encoding="utf-8"))
    except OSError:
        pass
    logging.basicConfig(
        level=level,
        format="%(asctime)s [%(levelname)s] %(name)s - %(message)s",
        handlers=handlers if handlers else None,
        force=True,
    )


SETTINGS = load_settings()
