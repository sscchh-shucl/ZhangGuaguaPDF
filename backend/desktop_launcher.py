"""
张瓜瓜PDF 原生 Windows 桌面应用主入口（基于 Edge WebView2 / pywebview）。

彻底告别浏览器地址栏，以真正独立的原生 Windows 软件窗口运行：
1. 内嵌本地 FastAPI/Uvicorn 引擎（端口 8765~8799 自适应防冲突，100% 离线运行）。
2. 启动独立原生窗口（支持任务栏专属图标、最大化阅读、全窗口拖拽 PDF 打开）。
3. 通过 JS Bridge 提供 Windows 原生「打开 PDF」「另存为」文件对话框。
4. 支持命令行传入 .pdf 文件路径（支持双击关联文件或右键「打开方式」直接阅读）。
"""

from __future__ import annotations

import argparse
import ctypes
import json
import logging
import os
import shutil
import socket
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import uvicorn

from app.core.config import SETTINGS, configure_logging, get_runtime_bundle_root, is_frozen_app
from app.core.desktop_instance import DesktopInstance
from app.main import app
from app.service.document_service import document_service
from app.service.reader_service import reader_service
from app.service import print_service

configure_logging(SETTINGS.log_level)
logger = logging.getLogger("pdf_studio_pro.desktop")

HOST = "127.0.0.1"
DEFAULT_PORT = 8765
PORT_SCAN_END = 8799


def _set_windows_app_id() -> None:
    """设置独立 AppUserModelID，确保 Windows 任务栏显示专属 张瓜瓜PDF 图标。"""
    if os.name != "nt":
        return
    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("PDFStudioPro.Desktop.App.1")
    except (AttributeError, OSError):
        pass


def _probe_health(port: int) -> bool:
    """探测本地后端服务是否就绪（强制绕过系统代理，防全局代理劫持 127.0.0.1）。"""
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(f"http://{HOST}:{port}/api/health", timeout=0.6) as resp:
            if resp.status != 200:
                return False
            data = json.loads(resp.read().decode("utf-8"))
            return str(data.get("appName", "")) == SETTINGS.app_name
    except (urllib.error.URLError, OSError, ValueError):
        return False


def _find_free_port(preferred: int = DEFAULT_PORT) -> int:
    """从 preferred 起寻找可用本地端口。"""
    for port in range(preferred, PORT_SCAN_END + 1):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind((HOST, port))
                return port
            except OSError:
                continue
    raise RuntimeError("No available local port in range 8765-8799")


def _wait_server_ready(port: int, timeout_sec: float = 20.0) -> bool:
    """等待本地 Uvicorn 服务启动完成。"""
    deadline = time.monotonic() + timeout_sec
    while time.monotonic() < deadline:
        if _probe_health(port):
            return True
        time.sleep(0.15)
    return False


def _resolve_icon_path() -> str | None:
    """定位打包内置的应用程序 .ico 图标路径。"""
    candidates = [
        get_runtime_bundle_root() / "assets" / "app.ico",
        Path(__file__).resolve().parent.parent / "installer" / "assets" / "app.ico",
    ]
    for path in candidates:
        if path.is_file():
            return str(path)
    return None


class DesktopBridge:
    """暴露给前端 window.pywebview.api 的原生桌面能力桥接类。"""

    def __init__(self, initial_doc: dict[str, Any] | None = None) -> None:
        self._window: Any = None
        self._initial_doc = initial_doc

    def attach_window(self, window: Any) -> None:
        """绑定已创建的 pywebview 窗口实例，以便弹出原生文件选择框。"""
        self._window = window

    def get_initial_doc(self) -> dict[str, Any]:
        """返回启动参数（双击/右键打开方式）预加载好的 PDF 文档，仅消费一次。"""
        doc = self._initial_doc
        self._initial_doc = None
        return {"document": doc}

    def open_pdf_dialog(self) -> dict[str, Any]:
        """弹出 Windows 原生「打开 PDF 文件」对话框并加载选中文档。"""
        if self._window is None:
            return {"error": "桌面窗口尚未就绪"}
        try:
            import webview

            open_mode = getattr(getattr(webview, "FileDialog", None), "OPEN", None) or getattr(
                webview, "OPEN_DIALOG", 10
            )
            result = self._window.create_file_dialog(
                open_mode,
                allow_multiple=False,
                file_types=("PDF 文档 (*.pdf)", "所有文件 (*.*)"),
            )
            if not result:
                return {"cancelled": True}
            selected_path = str(result[0]) if isinstance(result, (list, tuple)) else str(result)
            doc_info = reader_service.open_local_pdf(selected_path)
            return {"document": doc_info.model_dump()}
        except (OSError, ValueError, RuntimeError) as exc:
            logger.error("Failed to open PDF via native dialog: %s", exc)
            return {"error": str(exc)}

    def list_printers(self) -> dict[str, Any]:
        try:
            return print_service.printers()
        except Exception:
            logger.exception("Failed to enumerate printers")
            return {"error": "无法读取打印机，请检查 Windows 打印服务"}

    def printer_settings(self, printer: str, paper: str) -> dict[str, Any]:
        try:
            return print_service.capabilities(printer, paper)
        except Exception:
            logger.exception("Failed to read printer settings")
            return {"error": "无法读取设备设置，请刷新或更换打印机"}

    def print_pdf(self, doc_id: str, pages: list[int], printer: str, copies: int, options: dict) -> dict[str, Any]:
        try:
            _, path = document_service.get_pdf_path(doc_id)
            print_service.print_pdf(path, pages, printer, copies, options)
            return {"ok": True}
        except Exception as exc:
            logger.exception("Failed to print PDF")
            return {"error": f"打印未完成，请检查打印队列。{str(exc).splitlines()[0] if str(exc) else ''}"}

    def save_document_as(self, doc_id: str, suggested_name: str) -> dict[str, Any]:
        """弹出 Windows 原生「另存为」对话框，将处理结果直接保存到目标位置。"""
        if self._window is None:
            return {"error": "桌面窗口尚未就绪"}
        try:
            import webview

            src_path, default_name, _ = document_service.get_download_target(doc_id)
            target_name = suggested_name or default_name
            suffix = Path(target_name).suffix.lower()
            filter_map = {
                ".pdf": ("PDF 文档 (*.pdf)",),
                ".docx": ("Word 文档 (*.docx)",),
                ".md": ("Markdown 文档 (*.md)",),
                ".txt": ("纯文本文件 (*.txt)",),
                ".csv": ("CSV 表格 (*.csv)",),
                ".json": ("JSON 数据 (*.json)",),
                ".zip": ("ZIP 压缩包 (*.zip)",),
            }
            file_types = filter_map.get(suffix, ("所有文件 (*.*)",))
            save_mode = getattr(getattr(webview, "FileDialog", None), "SAVE", None) or getattr(
                webview, "SAVE_DIALOG", 30
            )
            save_target = self._window.create_file_dialog(
                save_mode,
                save_filename=target_name,
                file_types=file_types,
            )
            if not save_target:
                return {"cancelled": True}
            dest_raw = str(save_target[0]) if isinstance(save_target, (list, tuple)) else str(save_target)
            dest_path = Path(dest_raw)
            if suffix and dest_path.suffix.lower() != suffix:
                dest_path = dest_path.with_suffix(suffix)
            dest_path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src_path, dest_path)
            logger.info("Saved document doc_id=%s to %s", doc_id, dest_path)
            return {"saved": True, "path": str(dest_path)}
        except (OSError, ValueError, RuntimeError) as exc:
            logger.error("Failed to save document via native dialog: %s", exc)
            return {"error": str(exc)}

    def open_output_folder(self) -> dict[str, bool]:
        """在 Windows 资源管理器中打开本地输出目录。"""
        SETTINGS.outputs_dir.mkdir(parents=True, exist_ok=True)
        if hasattr(os, "startfile"):
            os.startfile(str(SETTINGS.outputs_dir))  # type: ignore[attr-defined]
        return {"ok": True}


def _preload_cli_pdf(pdf_arg: str | None) -> dict[str, Any] | None:
    """若通过双击 .pdf 或右键打开方式启动，提前校验并加载该文档。"""
    if not pdf_arg:
        return None
    try:
        doc = reader_service.open_local_pdf(pdf_arg)
        logger.info("Preloaded PDF from command-line argument: %s", pdf_arg)
        return doc.model_dump()
    except (OSError, ValueError) as exc:
        logger.warning("Failed to preload CLI PDF %s: %s", pdf_arg, exc)
        return None


def _open_in_window(window, path: str) -> None:
    if not window.events.loaded.wait(30):
        logger.error("桌面窗口未就绪")
        return
    if window.native is not None:
        hwnd = ctypes.c_void_p(window.native.Handle.ToInt64())
        user = ctypes.windll.user32
        if user.IsIconic(hwnd):
            user.ShowWindowAsync(hwnd, 9)  # SW_RESTORE，保留原来的最大化状态
        user.SetForegroundWindow(hwnd)
    if not path:
        return
    try:
        doc = reader_service.open_local_pdf(path)
        detail = {"document": doc.model_dump()}
    except (ValueError, OSError, RuntimeError) as exc:
        detail = {"error": str(exc)}
    # React 可能仍在首次挂载。事件被接收后即停止重试，不回读整个工作区。
    script = ("!window.dispatchEvent(new CustomEvent('desktop-open-pdf',"
              "{cancelable:true,detail:" + json.dumps(detail) + "}))")
    for _ in range(100):
        if window.evaluate_js(script):
            return
        time.sleep(.1)
    logger.error("阅读器未接收打开请求")


def main() -> None:
    """桌面原生应用主入口。"""
    parser = argparse.ArgumentParser(description=SETTINGS.app_name)
    parser.add_argument("file", nargs="?", default=None, help="启动时自动打开的本地 PDF 文件路径")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="首选本地监听端口")
    parser.add_argument("--headless", action="store_true", help="无窗口模式，仅运行后台服务（用于自动化测试）")
    parser.add_argument("--no-browser", action="store_true", help="兼容旧参数：等同无浏览器弹窗")
    parser.add_argument("--no-tray", action="store_true", help="兼容旧参数：等同无窗口后台模式")
    args, _ = parser.parse_known_args()

    _set_windows_app_id()
    instance = None
    if os.name == "nt" and not (args.headless or args.no_tray):
        instance = DesktopInstance(SETTINGS.workspace_dir)
    try:
        if instance and not instance.acquire_or_forward(args.file):
            return
        _run(args, instance)
    except TimeoutError as exc:
        if not instance:
            raise
        ctypes.windll.user32.MessageBoxW(None, str(exc), SETTINGS.app_name, 0x30)
    finally:
        if instance:
            instance.close()


def _run(args, instance: DesktopInstance | None) -> None:
    port = _find_free_port(args.port)
    url = f"http://{HOST}:{port}"
    initial_doc = _preload_cli_pdf(args.file)

    logger.info(
        "Launching 张瓜瓜PDF Desktop v%s (frozen=%s) at %s, workspace=%s",
        SETTINGS.version,
        is_frozen_app(),
        url,
        SETTINGS.workspace_dir,
    )

    # log_config=None 避免 windowed 模式 sys.stdout 为 None 时 uvicorn 日志初始化报错
    uv_config = uvicorn.Config(
        app=app,
        host=HOST,
        port=port,
        log_config=None,
        access_log=False,
    )
    server = uvicorn.Server(uv_config)

    # 自动化测试或无头模式直接运行服务
    if args.headless or args.no_tray:
        server.run()
        return

    server_thread = threading.Thread(target=server.run, name="uvicorn-engine", daemon=True)
    server_thread.start()

    if not _wait_server_ready(port):
        logger.error("Local backend engine failed to start within timeout")
        server.should_exit = True
        return

    import webview

    bridge = DesktopBridge(initial_doc=initial_doc)
    window = webview.create_window(
        title=SETTINGS.app_name,
        url=url,
        js_api=bridge,
        width=1400,
        height=900,
        min_size=(1040, 680),
        resizable=True,
        text_select=True,
    )
    bridge.attach_window(window)
    if instance:
        threading.Thread(target=instance.serve, args=(lambda path: _open_in_window(window, path),),
                         name="desktop-open", daemon=True).start()

    # 启动基于 Windows 内置 Edge WebView2 的原生桌面窗口（关闭窗口即优雅退出本地服务）
    icon_path = _resolve_icon_path()
    try:
        webview.start(
            gui="edgechromium",
            debug=False,
            icon=icon_path,
            storage_path=str(SETTINGS.workspace_dir.parent / "webview2_cache"),
        )
    except TypeError:
        # 兼容不接受 icon/storage_path 参数的 pywebview 版本
        webview.start(gui="edgechromium", debug=False)
    finally:
        logger.info("Desktop window closed, shutting down local engine")
        server.should_exit = True
        server_thread.join(timeout=4.0)


if __name__ == "__main__":
    main()
