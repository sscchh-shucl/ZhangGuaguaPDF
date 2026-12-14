"""
智能表单域（AcroForm）自动检测、生成、填写、扁平化与数据导出服务。
弥补开源 PDF 工具普遍缺少“类似 Acrobat Pro 自动识别可填表单域”的短板。
"""

from __future__ import annotations

import csv
import io
import json
import logging
import re
from pathlib import Path
from typing import Any

import pymupdf as fitz

from app.core.fonts import resolve_chinese_font_path
from app.core.security import ValidationError, parse_page_range
from app.repository.document_repository import DocumentRepository, document_repository
from app.schema.common import OperationResult
from app.schema.forms import (
    ApplyFormFieldsRequest,
    DetectedFormField,
    DetectFormsRequest,
    FillFormRequest,
)
from app.service.document_service import DocumentService, document_service

logger = logging.getLogger(__name__)

UNDERSCORE_RUN_RE = re.compile(r"[_＿]{3,}")
CHECKBOX_CHARS = {"□", "☐", "▢", "❏", "❐"}


def _clean_field_label(raw: str) -> str:
    """提取干净的邻近中文/英文标签文字，用于自动命名表单字段。"""
    cleaned = re.sub(r"[:：_＿\s\(\)（）\[\]【】]+", "", raw or "").strip()
    return cleaned[:24]


def _rects_overlap(a: list[float], b: list[float], threshold: float = 0.35) -> bool:
    """判断两个矩形框是否高度重叠，用于多策略检测结果的去重合并。"""
    ra = fitz.Rect(a)
    rb = fitz.Rect(b)
    inter = ra & rb
    if inter.is_empty:
        return False
    min_area = min(ra.get_area(), rb.get_area())
    if min_area <= 0:
        return False
    return (inter.get_area() / min_area) >= threshold


class FormService:
    """负责 AcroForm 表单域自动检测、创建、填写、扁平化和数据导出。"""

    def __init__(
        self,
        repo: DocumentRepository = document_repository,
        doc_service: DocumentService = document_service,
    ) -> None:
        self._repo = repo
        self._doc_service = doc_service

    @staticmethod
    def _find_nearby_label(
        words: list[tuple[float, float, float, float, str, int, int, int]],
        target_rect: fitz.Rect,
        side: str = "left",
    ) -> str:
        """
        根据目标控件矩形自动搜寻左侧（文本域）或右侧（复选框）最近的标签文字。
        """
        matched: list[tuple[float, str]] = []
        cy = (target_rect.y0 + target_rect.y1) / 2.0
        for wx0, wy0, wx1, wy1, text, *_ in words:
            if UNDERSCORE_RUN_RE.fullmatch(text.strip()) or text.strip() in CHECKBOX_CHARS:
                continue
            wcy = (wy0 + wy1) / 2.0
            if abs(wcy - cy) > max(14.0, target_rect.height * 0.9):
                continue

            if side == "left" and wx1 <= target_rect.x0 + 8.0 and (target_rect.x0 - wx1) <= 130.0:
                matched.append((target_rect.x0 - wx1, text))
            elif side == "right" and wx0 >= target_rect.x1 - 4.0 and (wx0 - target_rect.x1) <= 120.0:
                matched.append((wx0 - target_rect.x1, text))

        if not matched:
            return ""
        matched.sort(key=lambda item: item[0])
        # 取最近的 1~2 个词拼接为标签
        nearest = matched[:2]
        if side == "left":
            nearest.reverse()
        return _clean_field_label("".join(w for _, w in nearest))

    def detect_form_fields(self, request: DetectFormsRequest) -> OperationResult:
        """
        采用多策略组合自动检测潜在表单域：
        1. 连续下划线文本（如 姓名：________）-> 文本输入框；
        2. 矢量细水平线（drawing lines）-> 文本输入框；
        3. Unicode 空心方框（□/☐）与矢量小正方形 -> 复选框。
        """
        _, source_path = self._doc_service.get_pdf_path(request.docId)
        detected: list[DetectedFormField] = []
        used_names: set[str] = set()

        def make_unique_name(prefix: str, label: str, page_num: int) -> str:
            base = f"p{page_num}_{label}" if label else f"p{page_num}_{prefix}"
            candidate = base
            seq = 1
            while candidate in used_names:
                seq += 1
                candidate = f"{base}_{seq}"
            used_names.add(candidate)
            return candidate

        with fitz.open(source_path) as pdf:
            target_indices = parse_page_range(request.pageRange, pdf.page_count)
            for page_idx in target_indices:
                page = pdf[page_idx]
                page_num = page_idx + 1
                words = page.get_text("words")
                page_candidates: list[DetectedFormField] = []

                # 策略 A：扫描文本中的连续下划线和勾选框字符
                text_dict = page.get_text("dict")
                for block in text_dict.get("blocks", []):
                    if block.get("type") != 0:
                        continue
                    for line in block.get("lines", []):
                        for span in line.get("spans", []):
                            span_text = str(span.get("text", ""))
                            if not span_text:
                                continue
                            sx0, sy0, sx1, sy1 = [float(v) for v in span["bbox"]]
                            span_w = max(1.0, sx1 - sx0)
                            char_count = max(1, len(span_text))

                            # 匹配连续下划线片段
                            for match in UNDERSCORE_RUN_RE.finditer(span_text):
                                r_start = match.start() / char_count
                                r_end = match.end() / char_count
                                fx0 = sx0 + span_w * r_start
                                fx1 = sx0 + span_w * r_end
                                if (fx1 - fx0) < request.minLineWidth * 0.65:
                                    continue
                                field_rect = fitz.Rect(fx0, max(0.0, sy1 - 18.0), fx1, sy1 + 2.0)
                                # 若同一 span 左侧包含“姓名：”，优先直接提取
                                inline_prefix = _clean_field_label(span_text[: match.start()])
                                label = inline_prefix or self._find_nearby_label(words, field_rect, side="left")
                                rect_list = [round(field_rect.x0, 1), round(field_rect.y0, 1), round(field_rect.x1, 1), round(field_rect.y1, 1)]
                                if not any(_rects_overlap(rect_list, c.rect) for c in page_candidates):
                                    page_candidates.append(
                                        DetectedFormField(
                                            name=make_unique_name("text", label, page_num),
                                            label=label or "文本填写框",
                                            fieldType="text",
                                            page=page_num,
                                            rect=rect_list,
                                        )
                                    )

                            # 匹配 □ / ☐ 勾选符号
                            for ch_idx, ch in enumerate(span_text):
                                if ch not in CHECKBOX_CHARS:
                                    continue
                                cx0 = sx0 + span_w * (ch_idx / char_count)
                                cx1 = sx0 + span_w * ((ch_idx + 1) / char_count)
                                box_size = max(11.0, min(18.0, sy1 - sy0))
                                cb_rect = fitz.Rect(cx0, sy0, cx0 + box_size, sy0 + box_size)
                                inline_suffix = _clean_field_label(span_text[ch_idx + 1 : ch_idx + 10])
                                label = inline_suffix or self._find_nearby_label(words, cb_rect, side="right")
                                rect_list = [round(cb_rect.x0, 1), round(cb_rect.y0, 1), round(cb_rect.x1, 1), round(cb_rect.y1, 1)]
                                if not any(_rects_overlap(rect_list, c.rect) for c in page_candidates):
                                    page_candidates.append(
                                        DetectedFormField(
                                            name=make_unique_name("check", label, page_num),
                                            label=label or "复选框",
                                            fieldType="checkbox",
                                            page=page_num,
                                            rect=rect_list,
                                            value=False,
                                        )
                                    )

                # 策略 B：扫描矢量绘图元素（水平下划线 & 小方框勾选框）
                for drawing in page.get_drawings():
                    drect = drawing.get("rect")
                    if drect is None:
                        continue
                    w = float(drect.width)
                    h = float(drect.height)

                    # 水平细线：宽度够长、高度极小，且紧邻下方或右侧属于填表区
                    if w >= request.minLineWidth and h <= 3.5 and w < page.rect.width * 0.85:
                        field_rect = fitz.Rect(drect.x0, max(0.0, drect.y0 - 17.0), drect.x1, drect.y1 + 1.0)
                        # 检查该区域内是否已有大段静态印刷文字（避免把标题下分割线误判为表单框）
                        inside_text = page.get_text("text", clip=field_rect).strip()
                        if len(inside_text) <= 2:
                            label = self._find_nearby_label(words, field_rect, side="left")
                            rect_list = [round(field_rect.x0, 1), round(field_rect.y0, 1), round(field_rect.x1, 1), round(field_rect.y1, 1)]
                            if not any(_rects_overlap(rect_list, c.rect) for c in page_candidates):
                                page_candidates.append(
                                    DetectedFormField(
                                        name=make_unique_name("line", label, page_num),
                                        label=label or "横线填写域",
                                        fieldType="text",
                                        page=page_num,
                                        rect=rect_list,
                                    )
                                )

                    # 矢量空心小正方形 -> 复选框
                    elif 7.0 <= w <= 20.0 and 7.0 <= h <= 20.0 and 0.75 <= (w / h) <= 1.35:
                        cb_rect = fitz.Rect(drect.x0, drect.y0, drect.x1, drect.y1)
                        label = self._find_nearby_label(words, cb_rect, side="right")
                        rect_list = [round(cb_rect.x0, 1), round(cb_rect.y0, 1), round(cb_rect.x1, 1), round(cb_rect.y1, 1)]
                        if not any(_rects_overlap(rect_list, c.rect) for c in page_candidates):
                            page_candidates.append(
                                DetectedFormField(
                                    name=make_unique_name("box", label, page_num),
                                    label=label or "矢量复选框",
                                    fieldType="checkbox",
                                    page=page_num,
                                    rect=rect_list,
                                    value=False,
                                )
                            )

                page_candidates.sort(key=lambda f: (f.rect[1], f.rect[0]))
                detected.extend(page_candidates)

        return OperationResult(
            message=f"已自动识别出 {len(detected)} 个可填表单域，可微调后一键生成标准可填 PDF",
            document=None,
            extra={"fields": [f.model_dump() for f in detected]},
        )

    def apply_form_fields(self, request: ApplyFormFieldsRequest) -> OperationResult:
        """
        将用户确认的字段清单批量创建为标准 PDF AcroForm 控件。
        """
        if not request.fields:
            raise ValidationError("Form field list cannot be empty")
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_可填表单.pdf", is_output=True)

        created_count = 0
        with fitz.open(source_path) as pdf:
            if request.clearExisting:
                for pg in pdf:
                    for w in list(pg.widgets()):
                        pg.delete_widget(w)

            for field in request.fields:
                if field.page < 1 or field.page > pdf.page_count:
                    raise ValidationError(f"Field page out of bounds: {field.page}")
                page = pdf[field.page - 1]
                rect = fitz.Rect(field.rect)
                if rect.width < 6 or rect.height < 6:
                    continue

                widget = fitz.Widget()
                widget.rect = rect
                widget.field_name = field.name
                widget.field_label = field.label or field.name
                widget.border_color = (0.23, 0.51, 0.96)
                widget.border_width = 0.8
                widget.fill_color = (0.93, 0.96, 1.0)

                if field.fieldType == "checkbox":
                    widget.field_type = fitz.PDF_WIDGET_TYPE_CHECKBOX
                    widget.field_value = bool(field.value)
                else:
                    widget.field_type = fitz.PDF_WIDGET_TYPE_TEXT
                    widget.text_fontsize = max(8.0, min(12.0, rect.height * 0.65))
                    widget.text_color = (0.08, 0.12, 0.2)
                    widget.field_value = str(field.value or "")

                page.add_widget(widget)
                created_count += 1

            pdf.save(out_path, garbage=3, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="create_form_fields",
            summary=f"已生成 {created_count} 个标准 AcroForm 可填表单域",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已成功生成包含 {created_count} 个可填字段的标准表单 PDF",
            document=doc_info,
            extra={"createdCount": created_count},
        )

    def list_existing_fields(self, doc_id: str) -> list[dict[str, Any]]:
        """读取 PDF 文档中当前已有的所有 AcroForm 字段及当前值。"""
        _, source_path = self._doc_service.get_pdf_path(doc_id)
        results: list[dict[str, Any]] = []
        with fitz.open(source_path) as pdf:
            for page_idx, page in enumerate(pdf):
                for widget in page.widgets():
                    is_cb = widget.field_type == fitz.PDF_WIDGET_TYPE_CHECKBOX
                    raw_val = widget.field_value
                    if is_cb:
                        val: str | bool = str(raw_val).lower() not in {"", "off", "false", "0", "none"}
                    else:
                        val = "" if raw_val is None else str(raw_val)
                    results.append(
                        {
                            "name": widget.field_name or f"field_{page_idx + 1}",
                            "label": widget.field_label or widget.field_name or "",
                            "fieldType": "checkbox" if is_cb else "text",
                            "page": page_idx + 1,
                            "rect": [round(float(v), 1) for v in widget.rect],
                            "value": val,
                        }
                    )
        return results

    def fill_form(self, request: FillFormRequest) -> OperationResult:
        """
        填写已有 AcroForm 表单。
        当 flatten=True 时，直接用本机中文字体把填写内容烧录到页面正文层并移除表单控件，
        彻底解决不同阅读器打开后中文表单乱码或不显示的问题，同时防止后续篡改。
        """
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        font_path = resolve_chinese_font_path(request.fontKey)
        stem = Path(source_doc.filename).stem
        suffix_tag = "已填并扁平锁定" if request.flatten else "已填写表单"
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_{suffix_tag}.pdf", is_output=True)

        updated = 0
        with fitz.open(source_path) as pdf:
            for page in pdf:
                widgets = list(page.widgets())
                if not widgets:
                    continue
                if request.flatten and font_path is not None:
                    page.insert_font(fontname="zhform", fontfile=str(font_path))

                for widget in widgets:
                    fname = widget.field_name
                    if fname not in request.values:
                        continue
                    new_val = request.values[fname]
                    is_cb = widget.field_type == fitz.PDF_WIDGET_TYPE_CHECKBOX

                    if request.flatten:
                        rect = fitz.Rect(widget.rect)
                        if is_cb:
                            checked = bool(new_val) if isinstance(new_val, bool) else str(new_val).lower() in {"true", "1", "yes", "on"}
                            if checked:
                                # 绘制清晰的居中勾选对号矢量路径，不依赖特殊符号字体
                                p1 = fitz.Point(rect.x0 + rect.width * 0.2, rect.y0 + rect.height * 0.52)
                                p2 = fitz.Point(rect.x0 + rect.width * 0.44, rect.y0 + rect.height * 0.78)
                                p3 = fitz.Point(rect.x0 + rect.width * 0.82, rect.y0 + rect.height * 0.24)
                                shape = page.new_shape()
                                shape.draw_polyline([p1, p2, p3])
                                shape.finish(color=(0.06, 0.35, 0.75), width=max(1.4, rect.width * 0.14))
                                shape.commit()
                        else:
                            text_str = str(new_val or "").strip()
                            if text_str:
                                fsize = max(8.0, min(12.0, rect.height * 0.65))
                                font_name = "zhform" if font_path is not None else "china-s"
                                baseline = fitz.Point(rect.x0 + 2.0, rect.y1 - max(2.5, (rect.height - fsize) * 0.35))
                                page.insert_text(
                                    baseline,
                                    text_str,
                                    fontname=font_name,
                                    fontsize=fsize,
                                    color=(0.08, 0.12, 0.2),
                                )
                        page.delete_widget(widget)
                    else:
                        if is_cb:
                            widget.field_value = bool(new_val) if isinstance(new_val, bool) else str(new_val).lower() in {"true", "1", "yes", "on"}
                        else:
                            widget.field_value = str(new_val or "")
                        widget.update()
                    updated += 1

            if request.flatten:
                try:
                    pdf.subset_fonts()
                except RuntimeError as exc:
                    logger.warning("Font subsetting skipped for flattened form PDF: %s", exc)
            pdf.save(out_path, garbage=3, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="fill_form",
            summary=f"已填写 {updated} 个表单字段" + ("（已扁平化锁定防篡改）" if request.flatten else ""),
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已完成表单填写（共更新 {updated} 个字段）",
            document=doc_info,
            extra={"updatedCount": updated, "flattened": request.flatten},
        )

    def export_form_data(self, doc_id: str, fmt: str = "json") -> OperationResult:
        """将 PDF 表单字段数据导出为 JSON 或带 UTF-8 BOM 的 CSV（Excel 打开中文不乱码）。"""
        if fmt not in {"json", "csv"}:
            raise ValidationError("Export format must be 'json' or 'csv'")
        source_doc, _ = self._doc_service.get_pdf_path(doc_id)
        fields = self.list_existing_fields(doc_id)
        stem = Path(source_doc.filename).stem

        if fmt == "json":
            _, out_path, out_name = self._repo.create_file_path(f"{stem}_表单数据.json", is_output=True)
            out_path.write_text(json.dumps(fields, ensure_ascii=False, indent=2), encoding="utf-8")
            doc_info = self._doc_service.register_output_file(
                file_path=out_path,
                filename=out_name,
                media_type="application/json; charset=utf-8",
                operation="export_form_json",
                summary=f"已导出 {len(fields)} 条表单数据 (JSON)",
                source_doc_id=source_doc.id,
            )
            return OperationResult(message=f"已导出 {len(fields)} 条表单数据为 JSON", document=doc_info)

        _, out_path, out_name = self._repo.create_file_path(f"{stem}_表单数据.csv", is_output=True)
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["字段名", "标签", "类型", "页码", "填写值"])
        for f in fields:
            writer.writerow([f["name"], f["label"], f["fieldType"], f["page"], f["value"]])
        # 使用 utf-8-sig 写入 BOM，确保 Windows Excel 双击打开不出现中文乱码
        out_path.write_text(buf.getvalue(), encoding="utf-8-sig")
        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="text/csv; charset=utf-8",
            operation="export_form_csv",
            summary=f"已导出 {len(fields)} 条表单数据 (CSV)",
            source_doc_id=source_doc.id,
        )
        return OperationResult(message=f"已导出 {len(fields)} 条表单数据为 CSV", document=doc_info)


form_service = FormService()
