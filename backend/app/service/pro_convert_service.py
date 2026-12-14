"""
全能格式互转、表格提取转 Excel、两份 PDF 视觉与文本对比、文档属性管理与 PDF 解密服务。
"""

from __future__ import annotations

import base64
import csv
import difflib
import io
import logging
import zipfile
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import pymupdf as fitz
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from PIL import Image

from app.core.config import SETTINGS
from app.core.security import ValidationError, parse_page_range, sanitize_filename, validate_image_upload, validate_pdf_bytes
from app.repository.document_repository import DocumentRepository, document_repository
from app.schema.common import OperationResult
from app.schema.pro_convert import (
    ComparePdfsRequest,
    DocumentPropertiesUpdate,
    ExtractTablesRequest,
    PdfToImagesRequest,
)
from app.service.document_service import DocumentService, document_service

logger = logging.getLogger(__name__)
A4_SIZE_PT = (595.28, 841.89)


class ProConvertService:
    """补齐 Acrobat Pro 级别的转换、对比、属性与解密工具集。"""

    def __init__(
        self,
        repo: DocumentRepository = document_repository,
        doc_service: DocumentService = document_service,
    ) -> None:
        self._repo = repo
        self._doc_service = doc_service

    def images_to_pdf(
        self,
        files: list[tuple[str, bytes]],
        fit_a4: bool = True,
        output_name: str = "图片合成文档.pdf",
    ) -> OperationResult:
        """将多张 JPG/PNG/WEBP 图片按上传顺序合成为一份高清 PDF。"""
        if not files:
            raise ValidationError("请至少上传 1 张图片")
        if len(files) > 200:
            raise ValidationError("单次最多支持合并 200 张图片")

        safe_name = sanitize_filename(output_name, default_ext=".pdf")
        if not safe_name.lower().endswith(".pdf"):
            safe_name += ".pdf"
        _, out_path, out_name = self._repo.create_file_path(safe_name, is_output=True)

        with fitz.open() as pdf:
            for fname, raw in files:
                validate_image_upload(fname, raw)
                img = Image.open(io.BytesIO(raw))
                if img.mode not in {"RGB", "L"}:
                    img = img.convert("RGB")
                buf = io.BytesIO()
                img.save(buf, format="JPEG", quality=92, optimize=True)
                jpeg_bytes = buf.getvalue()
                iw, ih = img.size

                if fit_a4:
                    # 按图片横竖方向自动选用纵向或横向 A4，居中不拉伸
                    pw, ph = (A4_SIZE_PT[1], A4_SIZE_PT[0]) if iw > ih else A4_SIZE_PT
                    page = pdf.new_page(width=pw, height=ph)
                    margin = 18.0
                    avail_w = pw - margin * 2
                    avail_h = ph - margin * 2
                    scale = min(avail_w / max(1, iw), avail_h / max(1, ih))
                    dw, dh = iw * scale, ih * scale
                    rect = fitz.Rect((pw - dw) / 2.0, (ph - dh) / 2.0, (pw + dw) / 2.0, (ph + dh) / 2.0)
                    page.insert_image(rect, stream=jpeg_bytes)
                else:
                    # 保持原图宽高比例（按 96 DPI 换算为点尺寸）
                    pw = iw * 72.0 / 96.0
                    ph = ih * 72.0 / 96.0
                    page = pdf.new_page(width=pw, height=ph)
                    page.insert_image(page.rect, stream=jpeg_bytes)

            pdf.save(out_path, garbage=3, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="images_to_pdf",
            summary=f"已将 {len(files)} 张图片合成为 PDF",
        )
        return OperationResult(
            message=f"已成功将 {len(files)} 张图片合成为 PDF（共 {len(files)} 页）",
            document=doc_info,
        )

    def pdf_to_images_zip(self, request: PdfToImagesRequest) -> OperationResult:
        """将 PDF 逐页渲染为高清 PNG 或 JPG 图片并打包为 ZIP。"""
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(
            f"{stem}_{request.imageFormat.upper()}图片集.zip", is_output=True
        )

        ext = "jpg" if request.imageFormat == "jpg" else "png"
        with fitz.open(source_path) as pdf, zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            target_indices = parse_page_range(request.pageRange, pdf.page_count)
            for idx in target_indices:
                pix = pdf[idx].get_pixmap(dpi=request.dpi, alpha=False)
                if ext == "jpg":
                    img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                    buf = io.BytesIO()
                    img.save(buf, format="JPEG", quality=92, optimize=True)
                    img_bytes = buf.getvalue()
                else:
                    img_bytes = pix.tobytes("png")
                zf.writestr(f"{stem}_第{idx + 1:03d}页.{ext}", img_bytes)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/zip",
            operation="pdf_to_images",
            summary=f"已将 {len(target_indices)} 页转为 {request.dpi} DPI 高清 {ext.upper()} 图片",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已导出 {len(target_indices)} 页高清 {ext.upper()} 图片（ZIP 压缩包）",
            document=doc_info,
        )

    def extract_tables_to_excel(self, request: ExtractTablesRequest) -> OperationResult:
        """
        使用 PyMuPDF 原生表格检测器自动提取 PDF 中全部结构化表格，
        导出为带自动列宽与表头样式的标准 Excel (.xlsx) 或 UTF-8 BOM CSV。
        """
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        stem = Path(source_doc.filename).stem
        extracted_tables: list[tuple[int, int, list[list[str]]]] = []

        with fitz.open(source_path) as pdf:
            target_indices = parse_page_range(request.pageRange, pdf.page_count)
            for idx in target_indices:
                finder = pdf[idx].find_tables()
                tables = getattr(finder, "tables", []) if finder else []
                for t_idx, table in enumerate(tables, start=1):
                    rows = table.extract()
                    cleaned_rows = [
                        [("" if cell is None else str(cell).replace("\n", " ").strip()) for cell in row]
                        for row in rows
                    ]
                    if cleaned_rows:
                        extracted_tables.append((idx + 1, t_idx, cleaned_rows))

        if not extracted_tables:
            raise ValidationError("未在该 PDF 指定页面中检测到结构化表格（如为扫描件请先执行 OCR）")

        if request.outputFormat == "csv":
            _, out_path, out_name = self._repo.create_file_path(f"{stem}_提取表格.csv", is_output=True)
            buf = io.StringIO()
            writer = csv.writer(buf)
            for page_no, tbl_idx, rows in extracted_tables:
                writer.writerow([f"--- 第 {page_no} 页 表格 {tbl_idx} ---"])
                writer.writerows(rows)
                writer.writerow([])
            out_path.write_text(buf.getvalue(), encoding="utf-8-sig")
            doc_info = self._doc_service.register_output_file(
                file_path=out_path,
                filename=out_name,
                media_type="text/csv; charset=utf-8",
                operation="extract_tables_csv",
                summary=f"已提取 {len(extracted_tables)} 张表格 (CSV)",
                source_doc_id=source_doc.id,
            )
            return OperationResult(
                message=f"已成功识别并导出 {len(extracted_tables)} 张表格为 CSV",
                document=doc_info,
                extra={"tableCount": len(extracted_tables)},
            )

        wb = Workbook()
        wb.remove(wb.active)
        header_fill = PatternFill(start_color="EFF6FF", end_color="EFF6FF", fill_type="solid")
        header_font = Font(name="微软雅黑", bold=True, color="1E3A8A")
        body_font = Font(name="微软雅黑")

        for page_no, tbl_idx, rows in extracted_tables:
            sheet_title = f"第{page_no}页_表{tbl_idx}"[:31]
            ws = wb.create_sheet(title=sheet_title)
            col_widths: dict[int, int] = {}
            for r_idx, row in enumerate(rows, start=1):
                for c_idx, val in enumerate(row, start=1):
                    cell = ws.cell(row=r_idx, column=c_idx, value=val)
                    if r_idx == 1:
                        cell.fill = header_fill
                        cell.font = header_font
                    else:
                        cell.font = body_font
                    col_widths[c_idx] = max(col_widths.get(c_idx, 10), min(48, len(val) * 2 + 4))
            for c_idx, width in col_widths.items():
                ws.column_dimensions[ws.cell(row=1, column=c_idx).column_letter].width = width

        _, out_path, out_name = self._repo.create_file_path(f"{stem}_提取表格.xlsx", is_output=True)
        wb.save(str(out_path))
        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            operation="extract_tables_xlsx",
            summary=f"已提取 {len(extracted_tables)} 张表格为 Excel (.xlsx)",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已成功提取 {len(extracted_tables)} 张表格并导出为 Excel (.xlsx)",
            document=doc_info,
            extra={"tableCount": len(extracted_tables)},
        )

    def compare_pdfs(self, request: ComparePdfsRequest) -> OperationResult:
        """
        两份 PDF 逐页视觉像素 + 文本行级差异对比（对标 Acrobat Pro 比较文件）：
        对每一页计算视觉差异框（用醒目红框标注不同之处）并返回文本新增/删减摘要。
        """
        left_doc, left_path = self._doc_service.get_pdf_path(request.leftDocId)
        right_doc, right_path = self._doc_service.get_pdf_path(request.rightDocId)

        page_diffs: list[dict[str, Any]] = []
        changed_pages = 0

        with fitz.open(left_path) as lpdf, fitz.open(right_path) as rpdf:
            max_pages = min(max(lpdf.page_count, rpdf.page_count), 30)
            for idx in range(max_pages):
                has_left = idx < lpdf.page_count
                has_right = idx < rpdf.page_count
                l_text = lpdf[idx].get_text("text").splitlines() if has_left else []
                r_text = rpdf[idx].get_text("text").splitlines() if has_right else []

                diff_lines = [
                    line
                    for line in difflib.unified_diff(l_text, r_text, lineterm="", n=0)
                    if (line.startswith("+") or line.startswith("-"))
                    and not (line.startswith("+++") or line.startswith("---"))
                ]

                diff_percent = 0.0
                diff_img_b64 = ""
                if has_left and has_right:
                    lpix = lpdf[idx].get_pixmap(dpi=request.dpi, alpha=False)
                    rpix = rpdf[idx].get_pixmap(dpi=request.dpi, alpha=False)
                    l_arr = np.frombuffer(lpix.samples, dtype=np.uint8).reshape(lpix.height, lpix.width, 3)
                    r_arr = np.frombuffer(rpix.samples, dtype=np.uint8).reshape(rpix.height, rpix.width, 3)

                    h = max(l_arr.shape[0], r_arr.shape[0])
                    w = max(l_arr.shape[1], r_arr.shape[1])
                    l_pad = np.full((h, w, 3), 255, dtype=np.uint8)
                    r_pad = np.full((h, w, 3), 255, dtype=np.uint8)
                    l_pad[: l_arr.shape[0], : l_arr.shape[1]] = l_arr
                    r_pad[: r_arr.shape[0], : r_arr.shape[1]] = r_arr

                    abs_diff = cv2.absdiff(l_pad, r_pad)
                    gray_diff = cv2.cvtColor(abs_diff, cv2.COLOR_RGB2GRAY)
                    _, thresh = cv2.threshold(gray_diff, 22, 255, cv2.THRESH_BINARY)
                    diff_pixels = int(np.count_nonzero(thresh))
                    diff_percent = round((diff_pixels / max(1, h * w)) * 100.0, 2)

                    # 在右侧新版图像上用红框与浅红高亮标出全部视觉变动区域
                    annotated = r_pad.copy()
                    kernel = np.ones((7, 7), np.uint8)
                    dilated = cv2.dilate(thresh, kernel, iterations=2)
                    contours, _ = cv2.findContours(dilated, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                    for cnt in contours:
                        x, y, cw, ch = cv2.boundingRect(cnt)
                        if cw * ch < 30:
                            continue
                        overlay = annotated[y : y + ch, x : x + cw].copy()
                        red_tint = np.full_like(overlay, (239, 68, 68))
                        annotated[y : y + ch, x : x + cw] = cv2.addWeighted(overlay, 0.72, red_tint, 0.28, 0)
                        cv2.rectangle(annotated, (x, y), (x + cw, y + ch), (220, 38, 38), 2)

                    pil_out = Image.fromarray(annotated)
                    pil_out.thumbnail((880, 1200), Image.Resampling.LANCZOS)
                    buf = io.BytesIO()
                    pil_out.save(buf, format="JPEG", quality=82)
                    diff_img_b64 = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
                else:
                    diff_percent = 100.0

                is_changed = diff_percent > 0.05 or len(diff_lines) > 0
                if is_changed:
                    changed_pages += 1
                page_diffs.append(
                    {
                        "page": idx + 1,
                        "isChanged": is_changed,
                        "diffPercent": diff_percent,
                        "textDiffLines": diff_lines[:30],
                        "diffImageDataUrl": diff_img_b64,
                    }
                )

        return OperationResult(
            message=f"已完成对比「{left_doc.filename}」与「{right_doc.filename}」：共发现 {changed_pages} 页存在差异",
            document=None,
            extra={
                "changedPages": changed_pages,
                "totalComparedPages": len(page_diffs),
                "pages": page_diffs,
            },
        )

    def get_properties(self, doc_id: str) -> dict[str, Any]:
        """读取 PDF 文档详细属性（标题、作者、主题、关键词、版本、页数与尺寸）。"""
        doc, path = self._doc_service.get_pdf_path(doc_id)
        with fitz.open(path) as pdf:
            meta = pdf.metadata or {}
            rect = pdf[0].rect
            return {
                "docId": doc.id,
                "filename": doc.filename,
                "pageCount": pdf.page_count,
                "sizeBytes": doc.size_bytes,
                "pageWidthMm": round(float(rect.width) * 25.4 / 72.0, 1),
                "pageHeightMm": round(float(rect.height) * 25.4 / 72.0, 1),
                "title": str(meta.get("title") or ""),
                "author": str(meta.get("author") or ""),
                "subject": str(meta.get("subject") or ""),
                "keywords": str(meta.get("keywords") or ""),
                "creator": str(meta.get("creator") or ""),
                "producer": str(meta.get("producer") or ""),
            }

    def update_properties(self, request: DocumentPropertiesUpdate) -> OperationResult:
        """修改 PDF 文档属性并保存为新文件。"""
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_属性已更新.pdf", is_output=True)

        with fitz.open(source_path) as pdf:
            meta = dict(pdf.metadata or {})
            meta["title"] = request.title
            meta["author"] = request.author
            meta["subject"] = request.subject
            meta["keywords"] = request.keywords
            pdf.set_metadata(meta)
            pdf.save(out_path, garbage=3, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="update_properties",
            summary="已更新 PDF 文档属性元数据",
            source_doc_id=source_doc.id,
        )
        return OperationResult(message="已成功更新 PDF 文档属性", document=doc_info)

    def decrypt_uploaded_pdf(self, filename: str, content: bytes, password: str) -> OperationResult:
        """使用用户提供的密码解密加密 PDF 并导出无密码保护版。"""
        validate_pdf_bytes(content, SETTINGS.max_upload_size_bytes)
        stem = Path(sanitize_filename(filename)).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_已解密.pdf", is_output=True)

        with fitz.open(stream=content, filetype="pdf") as pdf:
            if pdf.needs_pass:
                ok = pdf.authenticate(password)
                if not ok:
                    raise ValidationError("密码错误，无法解密该 PDF 文档")
            pdf.save(out_path, encryption=fitz.PDF_ENCRYPT_NONE, garbage=3, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="decrypt_pdf",
            summary="已成功解除密码保护并生成无密 PDF",
        )
        return OperationResult(message="已成功解除 PDF 密码保护", document=doc_info)


pro_convert_service = ProConvertService()
