# -*- mode: python ; coding: utf-8 -*-
"""
PyInstaller 独立可执行打包配置（onedir 模式，启动速度快、无每次解压临时目录延迟）。
完整内嵌：
- 已编译好的 React 前端静态产物（frontend/dist -> frontend_dist）
- RapidOCR 全部 PP-OCRv4 ONNX 模型与配置文件
- PyMuPDF、pdf2docx、python-docx、OpenCV、ONNXRuntime、pystray
"""

from pathlib import Path
from PyInstaller.utils.hooks import collect_all, collect_data_files, collect_submodules

SPEC_DIR = Path(SPECPATH).resolve()
PROJECT_ROOT = SPEC_DIR.parent
BACKEND_DIR = PROJECT_ROOT / "backend"
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"
ASSETS_DIR = SPEC_DIR / "assets"

datas = [
    (str(FRONTEND_DIST), "frontend_dist"),
    (str(ASSETS_DIR), "assets"),
]
binaries = []
hiddenimports = [
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "multipart",
    "python_multipart",
    "clr",
    "webview",
    "webview.platforms.edgechromium",
    "webview.platforms.winforms",
    "bottle",
    "proxy_tools",
]

# 完整收集 RapidOCR（含内置 PP-OCRv4 ONNX 模型）、PyMuPDF、转 Word 及 pywebview 原生桌面运行库
for pkg in (
    "rapidocr_onnxruntime",
    "onnxruntime",
    "pymupdf",
    "docx",
    "pdf2docx",
    "openpyxl",
    "webview",
    "clr_loader",
    "pythonnet",
):
    pkg_datas, pkg_bins, pkg_hidden = collect_all(pkg)
    datas += pkg_datas
    binaries += pkg_bins
    hiddenimports += pkg_hidden

datas += collect_data_files("pyclipper")
hiddenimports += collect_submodules("app")

# 排除与运行无关的大型测试/GUI框架，缩减安装包体积
excludes = [
    "pytest",
    "tkinter",
    "matplotlib",
    "scipy",
    "IPython",
    "notebook",
    "PyQt5",
    "PyQt6",
    "PySide6",
]

a = Analysis(
    [str(BACKEND_DIR / "desktop_launcher.py")],
    pathex=[str(BACKEND_DIR)],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=excludes,
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="PDFStudioPro",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,  # 无黑框桌面体验，状态通过系统托盘与日志文件呈现
    disable_windowed_traceback=False,
    version=str(SPEC_DIR / "version_info.txt"),
    icon=str(ASSETS_DIR / "app.ico"),
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name="PDFStudioPro",
)
