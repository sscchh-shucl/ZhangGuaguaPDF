"""
中文办公增强服务：
1. 在线生成标准中文圆形电子公章/专用章（透明 PNG）。
2. 智能骑缝章：自动按页数等分切片并贴合页面右/左边缘，支持跳过封面与自动去白底。
3. 定点电子盖章：按页面百分比坐标精准盖章。
4. 防乱码中文矢量水印：加载 Windows 本机真实中文字体，支持平铺/居中、任意角度与透明度。
5. 智能中文目录/书签管理：自动提取中文章节标题生成多级大纲并支持可视化微调后写入 PDF。
"""

from __future__ import annotations

import io
import logging
import math
import re
from collections import Counter
from pathlib import Path
from typing import Any

import pymupdf as fitz
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from app.core.fonts import resolve_chinese_font_path
from app.core.security import ValidationError, parse_page_range, validate_image_upload
from app.repository.document_repository import DocumentRepository, document_repository
from app.schema.common import OperationResult
from app.schema.office import (
    AutoBookmarkRequest,
    BookmarkItem,
    GenerateSealRequest,
    SaveBookmarksRequest,
    WatermarkRequest,
)
from app.service.document_service import DocumentService, document_service

logger = logging.getLogger(__name__)

# 1 毫米对应的 PDF 点数（72 pt / 25.4 mm）
MM_TO_PT = 72.0 / 25.4

# 中文公文与学术文档常见多级标题正则
LEVEL1_PATTERNS = [
    re.compile(r"^第[一二三四五六七八九十百千0-9]+[章节篇部卷][\s:：]?.*$"),
    re.compile(r"^[一二三四五六七八九十]+、\s*\S+.*$"),
    re.compile(r"^(摘\s*要|目\s*录|引\s*言|前\s*言|结\s*论|参考文献|附\s*录|致\s*谢)$"),
    re.compile(r"^\d+\s+[\u4e00-\u9fa5A-Za-z].*$"),
]
LEVEL2_PATTERNS = [
    re.compile(r"^[（(][一二三四五六七八九十]+[)）]\s*\S+.*$"),
    re.compile(r"^\d+\.\d+(?!\.\d)\s+\S+.*$"),
    re.compile(r"^\d+\.\d+(?!\.\d)[\u4e00-\u9fa5].*$"),
]
LEVEL3_PATTERNS = [
    re.compile(r"^\d+\.\d+\.\d+\s*\S+.*$"),
    re.compile(r"^[（(]\d+[)）]\s*\S+.*$"),
]


def _hex_to_rgb_float(color_hex: str) -> tuple[float, float, float]:
    """将 #RRGGBB 转换为 PyMuPDF 使用的 0~1 RGB 元组。"""
    cleaned = color_hex.lstrip("#")
    return (
        int(cleaned[0:2], 16) / 255.0,
        int(cleaned[2:4], 16) / 255.0,
        int(cleaned[4:6], 16) / 255.0,
    )


def _hex_to_rgb_int(color_hex: str) -> tuple[int, int, int]:
    """将 #RRGGBB 转换为 Pillow 使用的 0~255 RGB 元组。"""
    cleaned = color_hex.lstrip("#")
    return (
        int(cleaned[0:2], 16),
        int(cleaned[2:4], 16),
        int(cleaned[4:6], 16),
    )


def _prepare_seal_image(
    raw_bytes: bytes,
    remove_white_bg: bool = True,
    opacity: float = 0.88,
) -> Image.Image:
    """
    载入印章图片并预处理：
    - 若开启 remove_white_bg，将接近纯白的背景自动转为透明通道（兼容扫描或白底 JPG 印章）；
    - 按指定透明度统一调节 Alpha 通道，使盖章效果自然透出底纹文字。
    """
    img = Image.open(io.BytesIO(raw_bytes)).convert("RGBA")
    arr = np.array(img, dtype=np.uint8)

    if remove_white_bg:
        # 亮度高于 235 且 RGB 通道差异小的像素视为白底，柔和置为透明
        r, g, b, a = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2], arr[:, :, 3]
        max_c = np.maximum(np.maximum(r, g), b)
        min_c = np.minimum(np.minimum(r, g), b)
        is_white_bg = (min_c > 225) & ((max_c - min_c) < 25)
        arr[:, :, 3] = np.where(is_white_bg, 0, a)

    alpha_scale = max(0.05, min(1.0, opacity))
    arr[:, :, 3] = np.clip(arr[:, :, 3].astype(np.float32) * alpha_scale, 0, 255).astype(np.uint8)
    processed = Image.fromarray(arr, mode="RGBA")

    # 自动裁剪透明外框，保证印章实际直径与设置毫米数精准一致
    bbox = processed.getbbox()
    if bbox:
        processed = processed.crop(bbox)
    return processed


class OfficeService:
    """中文特色办公增强服务实现。"""

    def __init__(
        self,
        repo: DocumentRepository = document_repository,
        doc_service: DocumentService = document_service,
    ) -> None:
        self._repo = repo
        self._doc_service = doc_service

    def generate_round_seal_png(self, request: GenerateSealRequest) -> bytes:
        """
        生成标准中文圆形电子公章/专用章透明 PNG 图像。
        采用高分辨率抗锯齿绘制外圈、五角星、环绕公司名称和用途落款。
        """
        size = request.sizePx
        # 采用 2 倍超采样绘制再降采样，获得印刷级平滑边缘
        canvas_size = size * 2
        cx = cy = canvas_size // 2
        radius = int(canvas_size * 0.45)
        ring_width = max(6, int(canvas_size * 0.018))
        r, g, b = _hex_to_rgb_int(request.colorHex)
        rgba = (r, g, b, 255)

        canvas = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
        draw = ImageDraw.Draw(canvas)

        # 绘制外圆环与内细圆环
        outer_bbox = [cx - radius, cy - radius, cx + radius, cy + radius]
        draw.ellipse(outer_bbox, outline=rgba, width=ring_width)
        inner_r = radius - ring_width - max(4, int(canvas_size * 0.008))
        draw.ellipse([cx - inner_r, cy - inner_r, cx + inner_r, cy + inner_r], outline=rgba, width=max(2, ring_width // 4))

        # 绘制标准中心五角星
        star_outer = int(radius * 0.28)
        star_inner = int(star_outer * 0.382)
        star_points: list[tuple[float, float]] = []
        for idx in range(10):
            angle_rad = math.radians(-90 + idx * 36)
            dist = star_outer if idx % 2 == 0 else star_inner
            star_points.append((cx + dist * math.cos(angle_rad), cy + dist * math.sin(angle_rad)))
        draw.polygon(star_points, fill=rgba)

        # 加载本机真实中文字体
        font_path = resolve_chinese_font_path(request.fontKey)
        name_text = request.companyName.strip()
        char_count = len(name_text)
        # 根据字数动态缩放环绕字号，保证多字不重叠、少字不空洞
        arc_font_size = int(radius * (0.21 if char_count <= 10 else 0.175 if char_count <= 16 else 0.145))
        center_font_size = int(radius * 0.165)
        code_font_size = int(radius * 0.088)

        def load_font(pt_size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
            if font_path is not None:
                return ImageFont.truetype(str(font_path), pt_size)
            return ImageFont.load_default()

        arc_font = load_font(arc_font_size)
        center_font = load_font(center_font_size)
        code_font = load_font(code_font_size)

        # 沿上半圆弧（默认跨越 210°~240°）逐字旋转排布单位全称
        span_deg = min(245.0, max(120.0, char_count * 17.5))
        start_deg = -90.0 - span_deg / 2.0
        step_deg = span_deg / max(1, char_count - 1) if char_count > 1 else 0.0
        text_radius = radius * 0.72

        for idx, ch in enumerate(name_text):
            deg = -90.0 if char_count == 1 else start_deg + idx * step_deg
            rad = math.radians(deg)
            tx = cx + text_radius * math.cos(rad)
            ty = cy + text_radius * math.sin(rad)

            char_box = Image.new("RGBA", (arc_font_size * 2, arc_font_size * 2), (0, 0, 0, 0))
            cdraw = ImageDraw.Draw(char_box)
            bbox = cdraw.textbbox((0, 0), ch, font=arc_font)
            cw = bbox[2] - bbox[0]
            ch_h = bbox[3] - bbox[1]
            cdraw.text(
                ((char_box.width - cw) / 2 - bbox[0], (char_box.height - ch_h) / 2 - bbox[1]),
                ch,
                font=arc_font,
                fill=rgba,
            )
            # 顺时针切线旋转：在正上方(-90°)不旋转，向左逆时针偏、向右顺时针偏
            rotated = char_box.rotate(-(deg + 90.0), resample=Image.Resampling.BICUBIC, expand=True)
            paste_x = int(round(tx - rotated.width / 2))
            paste_y = int(round(ty - rotated.height / 2))
            canvas.alpha_composite(rotated, (paste_x, paste_y))

        # 绘制下方横向用途文字（如“合同专用章”）
        if request.centerText.strip():
            ctext = request.centerText.strip()
            cbbox = draw.textbbox((0, 0), ctext, font=center_font)
            cw = cbbox[2] - cbbox[0]
            ch_h = cbbox[3] - cbbox[1]
            draw.text(
                (cx - cw / 2 - cbbox[0], cy + radius * 0.36 - ch_h / 2 - cbbox[1]),
                ctext,
                font=center_font,
                fill=rgba,
            )

        # 绘制底部编码
        if request.bottomCode.strip():
            code = request.bottomCode.strip()
            kbbox = draw.textbbox((0, 0), code, font=code_font)
            kw = kbbox[2] - kbbox[0]
            kh = kbbox[3] - kbbox[1]
            draw.text(
                (cx - kw / 2 - kbbox[0], cy + radius * 0.68 - kh / 2 - kbbox[1]),
                code,
                font=code_font,
                fill=rgba,
            )

        final_img = canvas.resize((size, size), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        final_img.save(buf, format="PNG")
        return buf.getvalue()

    def apply_cross_page_seal(
        self,
        doc_id: str,
        seal_bytes: bytes,
        seal_filename: str,
        edge: str = "right",
        seal_diameter_mm: float = 42.0,
        vertical_ratio: float = 0.5,
        opacity: float = 0.88,
        remove_white_bg: bool = True,
        skip_first_page: bool = False,
        page_range: str | None = None,
    ) -> OperationResult:
        """
        智能骑缝章：将印章沿水平方向按目标页数等分切片，精确盖在每页右侧或左侧边缘。
        """
        validate_image_upload(seal_filename, seal_bytes)
        if edge not in {"right", "left"}:
            raise ValidationError("edge must be 'right' or 'left'")
        if not (15.0 <= seal_diameter_mm <= 90.0):
            raise ValidationError("seal_diameter_mm must be between 15 and 90")
        if not (0.1 <= vertical_ratio <= 0.9):
            raise ValidationError("vertical_ratio must be between 0.1 and 0.9")

        source_doc, source_path = self._doc_service.get_pdf_path(doc_id)
        seal_img = _prepare_seal_image(seal_bytes, remove_white_bg=remove_white_bg, opacity=opacity)
        img_w, img_h = seal_img.size

        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_已盖骑缝章.pdf", is_output=True)

        with fitz.open(source_path) as pdf:
            target_indices = parse_page_range(page_range, pdf.page_count)
            if skip_first_page and 0 in target_indices and len(target_indices) > 1:
                target_indices = [idx for idx in target_indices if idx != 0]

            total_slices = len(target_indices)
            if total_slices < 1:
                raise ValidationError("No target pages selected for cross-page seal")

            seal_h_pt = seal_diameter_mm * MM_TO_PT
            seal_w_pt = seal_h_pt * (img_w / max(1, img_h))

            # 若页数极多导致每页分片像素不足 1 像素，提前给出清晰校验提示
            if img_w < total_slices:
                seal_img = seal_img.resize((total_slices * 4, int(img_h * (total_slices * 4 / img_w))), Image.Resampling.LANCZOS)
                img_w, img_h = seal_img.size

            for slice_idx, page_idx in enumerate(target_indices):
                page = pdf[page_idx]
                px0 = int(round(slice_idx * img_w / total_slices))
                px1 = int(round((slice_idx + 1) * img_w / total_slices))
                if px1 <= px0:
                    px1 = min(img_w, px0 + 1)
                slice_img = seal_img.crop((px0, 0, px1, img_h))

                slice_buf = io.BytesIO()
                slice_img.save(slice_buf, format="PNG")

                slice_w_pt = seal_w_pt * ((px1 - px0) / img_w)
                page_rect = page.rect
                center_y = page_rect.height * vertical_ratio
                y0 = max(0.0, center_y - seal_h_pt / 2.0)
                y1 = min(page_rect.height, y0 + seal_h_pt)

                if edge == "right":
                    target_rect = fitz.Rect(page_rect.width - slice_w_pt, y0, page_rect.width, y1)
                else:
                    target_rect = fitz.Rect(0.0, y0, slice_w_pt, y1)

                page.insert_image(target_rect, stream=slice_buf.getvalue(), overlay=True)

            pdf.save(out_path, garbage=3, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="cross_page_seal",
            summary=f"已对 {total_slices} 页加盖智能骑缝章（直径 {seal_diameter_mm:.0f}mm）",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已完成智能骑缝章加盖（共 {total_slices} 页平均切分贴合边缘）",
            document=doc_info,
            extra={"stampedPages": total_slices},
        )

    def apply_page_stamp(
        self,
        doc_id: str,
        seal_bytes: bytes,
        seal_filename: str,
        x_ratio: float = 0.78,
        y_ratio: float = 0.80,
        seal_diameter_mm: float = 42.0,
        opacity: float = 0.88,
        remove_white_bg: bool = True,
        page_range: str | None = None,
    ) -> OperationResult:
        """
        在指定页面和百分比坐标处加盖透明电子印章。
        """
        validate_image_upload(seal_filename, seal_bytes)
        if not (0.02 <= x_ratio <= 0.98) or not (0.02 <= y_ratio <= 0.98):
            raise ValidationError("Stamp position ratio must be between 0.02 and 0.98")
        if not (10.0 <= seal_diameter_mm <= 120.0):
            raise ValidationError("seal_diameter_mm must be between 10 and 120")

        source_doc, source_path = self._doc_service.get_pdf_path(doc_id)
        seal_img = _prepare_seal_image(seal_bytes, remove_white_bg=remove_white_bg, opacity=opacity)
        img_w, img_h = seal_img.size
        buf = io.BytesIO()
        seal_img.save(buf, format="PNG")
        png_bytes = buf.getvalue()

        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_已盖电子章.pdf", is_output=True)

        with fitz.open(source_path) as pdf:
            target_indices = parse_page_range(page_range, pdf.page_count)
            seal_h_pt = seal_diameter_mm * MM_TO_PT
            seal_w_pt = seal_h_pt * (img_w / max(1, img_h))

            for page_idx in target_indices:
                page = pdf[page_idx]
                cx = page.rect.width * x_ratio
                cy = page.rect.height * y_ratio
                rect = fitz.Rect(
                    cx - seal_w_pt / 2.0,
                    cy - seal_h_pt / 2.0,
                    cx + seal_w_pt / 2.0,
                    cy + seal_h_pt / 2.0,
                )
                page.insert_image(rect, stream=png_bytes, overlay=True)

            pdf.save(out_path, garbage=3, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="page_stamp",
            summary=f"已在 {len(target_indices)} 页加盖电子印章",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已完成电子印章加盖（共处理 {len(target_indices)} 页）",
            document=doc_info,
            extra={"stampedPages": len(target_indices)},
        )

    def apply_chinese_watermark(self, request: WatermarkRequest) -> OperationResult:
        """
        写入原生中文字体矢量水印（通过 TextWriter + 仿射旋转矩阵 + 透明度，杜绝中文方块乱码）。
        """
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        font_path = resolve_chinese_font_path(request.fontKey)
        font = fitz.Font(fontfile=str(font_path)) if font_path else fitz.Font("china-s")
        rgb = _hex_to_rgb_float(request.colorHex)

        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_中文水印.pdf", is_output=True)

        text_width = font.text_length(request.text, fontsize=request.fontSize)
        rot_matrix = fitz.Matrix(request.angle)

        with fitz.open(source_path) as pdf:
            target_indices = parse_page_range(request.pageRange, pdf.page_count)
            for page_idx in target_indices:
                page = pdf[page_idx]
                rect = page.rect
                if request.layout == "center":
                    centers = [(rect.width / 2.0, rect.height / 2.0)]
                else:
                    # 扩大平铺网格边界，确保旋转倾斜后四角依然均匀铺满水印
                    centers = []
                    y = -request.spacingY
                    row = 0
                    while y < rect.height + request.spacingY:
                        x_offset = (request.spacingX / 2.0) if (row % 2 == 1) else 0.0
                        x = -request.spacingX + x_offset
                        while x < rect.width + request.spacingX:
                            centers.append((x, y))
                            x += request.spacingX
                        y += request.spacingY
                        row += 1

                for cx, cy in centers:
                    tw = fitz.TextWriter(rect, opacity=request.opacity, color=rgb)
                    origin = fitz.Point(cx - text_width / 2.0, cy + request.fontSize * 0.35)
                    tw.append(origin, request.text, font=font, fontsize=request.fontSize)
                    tw.write_text(
                        page,
                        opacity=request.opacity,
                        color=rgb,
                        morph=(fitz.Point(cx, cy), rot_matrix),
                        overlay=True,
                    )

            # 对水印嵌入的中文字体做子集化，显著缩小输出 PDF 文件体积
            try:
                pdf.subset_fonts()
            except RuntimeError as exc:
                logger.warning("Font subsetting skipped for watermark PDF: %s", exc)
            pdf.save(out_path, garbage=3, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="chinese_watermark",
            summary=f"已添加中文字体水印（{len(target_indices)} 页，{request.layout}）",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已完成防乱码中文水印添加（共 {len(target_indices)} 页）",
            document=doc_info,
            extra={"watermarkedPages": len(target_indices)},
        )

    def get_bookmarks(self, doc_id: str) -> list[dict[str, Any]]:
        """读取 PDF 现有大纲书签列表。"""
        _, source_path = self._doc_service.get_pdf_path(doc_id)
        with fitz.open(source_path) as pdf:
            toc = pdf.get_toc(simple=True)
            return [
                {"level": int(item[0]), "title": str(item[1]), "page": max(1, int(item[2]))}
                for item in toc
            ]

    @staticmethod
    def _normalize_toc(items: list[dict[str, Any]], max_page: int) -> list[list[Any]]:
        """
        规范化书签层级：PyMuPDF 要求第一条书签必须为 level=1，
        且任意后继条目的 level 不能比前一条跳跃超过 +1。
        """
        normalized: list[list[Any]] = []
        prev_level = 0
        for item in items:
            title = str(item["title"]).strip()
            if not title:
                continue
            page = max(1, min(max_page, int(item["page"])))
            level = max(1, min(6, int(item["level"])))
            if not normalized:
                level = 1
            elif level > prev_level + 1:
                level = prev_level + 1
            normalized.append([level, title[:180], page])
            prev_level = level
        return normalized

    def detect_chinese_bookmarks(self, request: AutoBookmarkRequest) -> OperationResult:
        """
        智能扫描中文公文、论文、电子书的字号层级与常见章节编号正则，自动提取多级目录树。
        """
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        candidates: list[dict[str, Any]] = []

        with fitz.open(source_path) as pdf:
            # 第一遍：统计全文最常见字号作为正文基准字号
            size_counter: Counter[float] = Counter()
            page_lines: list[tuple[int, str, float, bool, float]] = []

            for page_idx, page in enumerate(pdf):
                page_h = float(page.rect.height)
                text_dict = page.get_text("dict")
                for block in text_dict.get("blocks", []):
                    if block.get("type") != 0:
                        continue
                    for line in block.get("lines", []):
                        spans = line.get("spans", [])
                        if not spans:
                            continue
                        raw_text = "".join(str(s.get("text", "")) for s in spans).strip()
                        if not raw_text:
                            continue
                        max_size = max(float(s.get("size", 10.0)) for s in spans)
                        is_bold = any(
                            (int(s.get("flags", 0)) & 16) != 0 or "bold" in str(s.get("font", "")).lower()
                            for s in spans
                        )
                        y_pos = float(line.get("bbox", [0, 0, 0, 0])[1])
                        size_counter[round(max_size, 1)] += len(raw_text)
                        # 忽略页眉页脚极边缘文字
                        if page_h * 0.04 <= y_pos <= page_h * 0.94:
                            page_lines.append((page_idx + 1, raw_text, max_size, is_bold, y_pos))

            body_size = size_counter.most_common(1)[0][0] if size_counter else 10.5

            # 第二遍：结合正则结构与排版视觉特征分级识别标题
            seen_keys: set[tuple[int, str]] = set()
            for page_num, text, size, is_bold, _ in page_lines:
                clean = re.sub(r"\s+", " ", text).strip()
                # 标题通常较短，且不以句号/分号/逗号结尾
                if len(clean) < 2 or len(clean) > 55:
                    continue
                if clean[-1] in "。；;，,！!？?":
                    continue
                # 跳过纯数字页码或目录页内的点线引导符
                if clean.isdigit() or "……" in clean or "...." in clean:
                    continue

                detected_level: int | None = None
                if any(pat.match(clean) for pat in LEVEL1_PATTERNS):
                    detected_level = 1
                elif any(pat.match(clean) for pat in LEVEL2_PATTERNS):
                    detected_level = 2
                elif any(pat.match(clean) for pat in LEVEL3_PATTERNS):
                    detected_level = 3
                elif size >= body_size * 1.38:
                    detected_level = 1
                elif size >= body_size * 1.18 and is_bold:
                    detected_level = 2

                if detected_level is not None and detected_level <= request.maxLevel:
                    dedup_key = (page_num, clean)
                    if dedup_key not in seen_keys:
                        seen_keys.add(dedup_key)
                        candidates.append({"level": detected_level, "title": clean, "page": page_num})

            normalized = self._normalize_toc(candidates, pdf.page_count)
            structured = [{"level": r[0], "title": r[1], "page": r[2]} for r in normalized]

            if request.applyImmediately and normalized:
                stem = Path(source_doc.filename).stem
                _, out_path, out_name = self._repo.create_file_path(f"{stem}_已生成目录.pdf", is_output=True)
                pdf.set_toc(normalized)
                pdf.save(out_path, garbage=3, deflate=True)
                doc_info = self._doc_service.register_output_file(
                    file_path=out_path,
                    filename=out_name,
                    media_type="application/pdf",
                    operation="auto_bookmarks",
                    summary=f"自动识别并写入 {len(structured)} 条中文目录书签",
                    source_doc_id=source_doc.id,
                )
                return OperationResult(
                    message=f"已自动识别并写入 {len(structured)} 条目录书签",
                    document=doc_info,
                    extra={"bookmarks": structured, "bodyFontSize": body_size},
                )

        return OperationResult(
            message=f"已智能识别出 {len(structured)} 条候选目录书签，可在下方微调后一键写入",
            document=None,
            extra={"bookmarks": structured, "bodyFontSize": body_size},
        )

    def save_bookmarks(self, request: SaveBookmarksRequest) -> OperationResult:
        """将用户编辑确认后的目录树写入 PDF。"""
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_已更新书签.pdf", is_output=True)

        with fitz.open(source_path) as pdf:
            raw_items = [item.model_dump() for item in request.bookmarks]
            normalized = self._normalize_toc(raw_items, pdf.page_count)
            pdf.set_toc(normalized)
            pdf.save(out_path, garbage=3, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="save_bookmarks",
            summary=f"已写入 {len(normalized)} 条目录书签",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已成功写入 {len(normalized)} 条目录书签",
            document=doc_info,
            extra={"bookmarkCount": len(normalized)},
        )


office_service = OfficeService()
