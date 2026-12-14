"""
Windows 本地与跨平台中文字体定位模块。
用于彻底解决开源 PDF 工具在写入中文水印、印章、OCR 文本层与文字替换时出现方块乱码的问题。
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

# 按优先级定义常见中文字体映射，兼顾 Windows 默认字体与常见开源字体
FONT_CATALOG: dict[str, list[str]] = {
    "yahei": ["msyh.ttc", "msyh.ttf", "msyhbd.ttc", "NotoSansCJK-Regular.ttc"],
    "simsun": ["simsun.ttc", "simsun.ttf", "STSong.ttf"],
    "simhei": ["simhei.ttf", "msyhbd.ttc", "NotoSansCJK-Bold.ttc"],
    "kaiti": ["simkai.ttf", "STKaiti.ttf", "simsun.ttc"],
    "fangsong": ["simfang.ttf", "STFangsong.ttf", "simsun.ttc"],
}


def get_system_font_dirs() -> list[Path]:
    """
    返回当前操作系统可能存放字体的目录列表。
    """
    dirs: list[Path] = []
    win_dir = os.getenv("WINDIR", r"C:\Windows")
    dirs.append(Path(win_dir) / "Fonts")

    local_app_data = os.getenv("LOCALAPPDATA")
    if local_app_data:
        dirs.append(Path(local_app_data) / "Microsoft" / "Windows" / "Fonts")

    # 兼容 Linux / WSL 环境字体目录
    dirs.extend([
        Path("/usr/share/fonts"),
        Path("/usr/local/share/fonts"),
    ])
    return [d for d in dirs if d.exists()]


def resolve_chinese_font_path(font_key: str = "yahei") -> Optional[Path]:
    """
    根据字体代号解析本机可用的中文字体文件绝对路径。

    Args:
        font_key: 字体代号（yahei/simsun/simhei/kaiti/fangsong）。

    Returns:
        匹配到的字体路径；若系统无任何中文字体则返回 None。
    """
    candidates = list(FONT_CATALOG.get(font_key.lower(), FONT_CATALOG["yahei"]))
    # 追加全部候选作为兜底，确保总能找到一个支持中文的字体
    for fallback_list in FONT_CATALOG.values():
        for name in fallback_list:
            if name not in candidates:
                candidates.append(name)

    font_dirs = get_system_font_dirs()
    for font_name in candidates:
        for directory in font_dirs:
            direct = directory / font_name
            if direct.is_file():
                return direct

    logger.warning("No local Chinese font file found on system for key=%s", font_key)
    return None


def list_available_fonts() -> list[dict[str, str]]:
    """
    列出当前本机真实可用的中文字体选项，供前端下拉选择。
    """
    labels = {
        "yahei": "微软雅黑 (推荐)",
        "simsun": "宋体 (公文正文)",
        "simhei": "黑体 (醒目/印章)",
        "kaiti": "楷体 (批注/落款)",
        "fangsong": "仿宋 (公文标准)",
    }
    available: list[dict[str, str]] = []
    for key, label in labels.items():
        path = resolve_chinese_font_path(key)
        if path is not None:
            available.append({"key": key, "label": label, "fileName": path.name})
    return available
