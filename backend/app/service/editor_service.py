"""
高级编辑与页面精修服务：
1. 局部文字查找与真删除式替换（自动提取原字号、背景色并嵌入中文字体回填）。
2. 批量图片列出（含缩略图）、ZIP 打包提取与原地无损替换。
3. 统一页面尺寸（矢量无损缩放至标准 A4/A3/Letter）。
4. 智能自动去白边。
5. 多档位深度压缩（无损 / 均衡 / 强力 + 灰度可选）。
"""

from __future__ import annotations

import base64
import io
import logging
import zipfile
from pathlib import Path
from typing import Any

import pymupdf as fitz
import numpy as np
from PIL import Image

from app.core.fonts import resolve_chinese_font_path
from app.core.security import ValidationError, parse_page_range, validate_image_upload
from app.repository.document_repository import DocumentRepository, document_repository
from app.schema.common import OperationResult
from app.schema.editor import (
    CompressPdfRequest,
    CropMarginsRequest,
    StandardizePagesRequest,
    TextReplaceRequest,
    TextSearchRequest,
)
from app.service.document_service import DocumentService, document_service

logger = logging.getLogger(__name__)

MM_TO_PT = 72.0 / 25.4
PAGE_PRESETS_PT: dict[str, tuple[float, float]] = {
    "A4": (595.28, 841.89),
    "A3": (841.89, 1190.55),
    "Letter": (612.0, 792.0),
    "Legal": (612.0, 1008.0),
}


def _hex_to_rgb_float(color_hex: str) -> tuple[float, float, float]:
    """将十六进制颜色值转换为 0~1 RGB 浮点元组。"""
    cleaned = color_hex.lstrip("#")
    return (
        int(cleaned[0:2], 16) / 255.0,
        int(cleaned[2:4], 16) / 255.0,
        int(cleaned[4:6], 16) / 255.0,
    )


def _int_color_to_rgb_float(color_int: int) -> tuple[float, float, float]:
    """将 PyMuPDF span 的 24-bit 整型颜色值转换为 RGB 浮点元组。"""
    r = ((color_int >> 16) & 255) / 255.0
    g = ((color_int >> 8) & 255) / 255.0
    b = (color_int & 255) / 255.0
    return (r, g, b)


def _sample_background_rgb(page: fitz.Page, rect: fitz.Rect) -> tuple[float, float, float]:
    """
    采样目标文字框外沿极细边框的像素中位数作为背景色，
    在彩色表格单元格或浅灰底纹上替换文字时不会留下突兀的纯白补丁。
    """
    clip = fitz.Rect(
        max(0.0, rect.x0 - 2.0),
        max(0.0, rect.y0 - 2.0),
        min(page.rect.width, rect.x1 + 2.0),
        min(page.rect.height, rect.y1 + 2.0),
    )
    if clip.width <= 1 or clip.height <= 1:
        return (1.0, 1.0, 1.0)
    pix = page.get_pixmap(clip=clip, dpi=72, alpha=False)
    arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
    border = np.concatenate([arr[0, :, :], arr[-1, :, :], arr[:, 0, :], arr[:, -1, :]], axis=0)
    med = np.median(border, axis=0)
    # 极接近纯白时归整为纯白，避免轻微压缩噪点
    if float(med.min()) > 242:
        return (1.0, 1.0, 1.0)
    return (float(med[0]) / 255.0, float(med[1]) / 255.0, float(med[2]) / 255.0)


class EditorService:
    """提供 PDF 文字替换、图片管理、页面标准化与深度压缩服务。"""

    def __init__(
        self,
        repo: DocumentRepository = document_repository,
        doc_service: DocumentService = document_service,
    ) -> None:
        self._repo = repo
        self._doc_service = doc_service

    def search_text(self, request: TextSearchRequest) -> OperationResult:
        """按页查找指定文字并返回命中次数与定位摘要。"""
        _, source_path = self._doc_service.get_pdf_path(request.docId)
        hits: list[dict[str, Any]] = []
        total_matches = 0
        flags = 0 if request.caseSensitive else fitz.TEXT_DEHYPHENATE

        with fitz.open(source_path) as pdf:
            target_indices = parse_page_range(request.pageRange, pdf.page_count)
            for idx in target_indices:
                page = pdf[idx]
                rects = page.search_for(request.query, flags=flags)
                if request.caseSensitive:
                    # PyMuPDF search_for 默认不区分大小写，开启区分大小写时二次核验精确匹配
                    rects = [r for r in rects if request.query in page.get_text("text", clip=r + (-2, -2, 2, 2))]
                if rects:
                    total_matches += len(rects)
                    hits.append(
                        {
                            "page": idx + 1,
                            "count": len(rects),
                            "rects": [[round(float(v), 1) for v in r] for r in rects[:20]],
                        }
                    )

        return OperationResult(
            message=f"共在 {len(hits)} 个页面中找到 {total_matches} 处匹配",
            document=None,
            extra={"totalMatches": total_matches, "pages": hits},
        )

    def replace_text(self, request: TextReplaceRequest) -> OperationResult:
        """
        真删除式局部文字替换：
        使用 PDF Redaction 真正清除旧文字（不残留可搜索旧内容），
        保留原位置背景色、自动推算原字号并用本地中文字体精准回填新文字。
        """
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        font_path = resolve_chinese_font_path(request.fontKey)
        measure_font = fitz.Font(fontfile=str(font_path)) if font_path else fitz.Font("china-s")
        custom_color = _hex_to_rgb_float(request.textColorHex) if request.textColorHex else None

        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_文字替换.pdf", is_output=True)

        total_replaced = 0
        with fitz.open(source_path) as pdf:
            target_indices = parse_page_range(request.pageRange, pdf.page_count)
            for idx in target_indices:
                page = pdf[idx]
                rects = page.search_for(request.searchText)
                if request.caseSensitive:
                    rects = [r for r in rects if request.searchText in page.get_text("text", clip=r + (-2, -2, 2, 2))]
                if not rects:
                    continue

                # 在执行 redaction 清除前，先采样每个命中位置的原字号、原文字颜色与背景色
                placements: list[tuple[fitz.Rect, float, tuple[float, float, float]]] = []
                for rect in rects:
                    detected_size = max(7.0, min(28.0, rect.height * 0.78))
                    detected_color = custom_color or (0.08, 0.08, 0.08)
                    clip_dict = page.get_text("dict", clip=rect + (-1, -1, 1, 1))
                    for blk in clip_dict.get("blocks", []):
                        for ln in blk.get("lines", []):
                            for sp in ln.get("spans", []):
                                if str(sp.get("text", "")).strip():
                                    detected_size = float(sp.get("size", detected_size))
                                    if custom_color is None and isinstance(sp.get("color"), int):
                                        detected_color = _int_color_to_rgb_float(sp["color"])
                                    break

                    bg_rgb = _sample_background_rgb(page, rect)
                    page.add_redact_annot(rect + (-0.5, -0.5, 0.5, 0.5), fill=bg_rgb)
                    placements.append((rect, detected_size, detected_color))

                # 不破坏附近图片，仅清除命中区域文字内容流
                page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)

                font_alias = "zhrep"
                if font_path is not None:
                    page.insert_font(fontname=font_alias, fontfile=str(font_path))
                else:
                    font_alias = "china-s"

                for rect, font_size, color_rgb in placements:
                    if request.replaceText:
                        # 当新文本显著宽于原框时，允许轻度向右延展并在必要时微缩字号防遮挡右侧内容
                        avail_w = max(rect.width * 1.15, rect.width + 6.0)
                        text_w = measure_font.text_length(request.replaceText, fontsize=font_size)
                        final_size = font_size
                        if text_w > avail_w and text_w > 0:
                            final_size = max(5.5, font_size * (avail_w / text_w))
                        baseline = fitz.Point(rect.x0, rect.y1 - max(1.2, rect.height * 0.16))
                        page.insert_text(
                            baseline,
                            request.replaceText,
                            fontname=font_alias,
                            fontsize=final_size,
                            color=color_rgb,
                        )
                    total_replaced += 1

            if total_replaced == 0:
                raise ValidationError(f"未在指定页面中找到文本：{request.searchText}")

            try:
                pdf.subset_fonts()
            except RuntimeError as exc:
                logger.warning("Font subsetting skipped after text replace: %s", exc)
            pdf.save(out_path, garbage=4, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="replace_text",
            summary=f"已将「{request.searchText}」替换为「{request.replaceText}」（共 {total_replaced} 处）",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已完成局部文字替换（共替换 {total_replaced} 处并彻底移除旧文字层）",
            document=doc_info,
            extra={"replacedCount": total_replaced},
        )

    def list_images(self, doc_id: str) -> list[dict[str, Any]]:
        """列出 PDF 内所有嵌入图片的详细信息与轻量预览缩略图。"""
        _, source_path = self._doc_service.get_pdf_path(doc_id)
        images: list[dict[str, Any]] = []
        seen_xrefs: set[int] = set()

        with fitz.open(source_path) as pdf:
            for page_idx, page in enumerate(pdf):
                for img_meta in page.get_images(full=True):
                    xref = int(img_meta[0])
                    if xref in seen_xrefs:
                        continue
                    seen_xrefs.add(xref)
                    try:
                        extracted = pdf.extract_image(xref)
                    except (RuntimeError, ValueError):
                        continue
                    if not extracted or not extracted.get("image"):
                        continue

                    raw = extracted["image"]
                    thumb_b64 = ""
                    try:
                        pil_img = Image.open(io.BytesIO(raw)).convert("RGB")
                        pil_img.thumbnail((200, 200), Image.Resampling.LANCZOS)
                        buf = io.BytesIO()
                        pil_img.save(buf, format="JPEG", quality=78)
                        thumb_b64 = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
                    except OSError:
                        thumb_b64 = ""

                    images.append(
                        {
                            "xref": xref,
                            "page": page_idx + 1,
                            "width": int(extracted.get("width", 0)),
                            "height": int(extracted.get("height", 0)),
                            "ext": str(extracted.get("ext", "png")),
                            "sizeBytes": len(raw),
                            "thumbnailDataUrl": thumb_b64,
                        }
                    )

        return images

    def extract_all_images_zip(self, doc_id: str) -> OperationResult:
        """将 PDF 内的全部内嵌图片原图无损提取并打包为 ZIP 压缩包。"""
        source_doc, source_path = self._doc_service.get_pdf_path(doc_id)
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_全部图片.zip", is_output=True)

        count = 0
        seen_xrefs: set[int] = set()
        with fitz.open(source_path) as pdf, zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for page_idx, page in enumerate(pdf):
                for img_idx, img_meta in enumerate(page.get_images(full=True), start=1):
                    xref = int(img_meta[0])
                    if xref in seen_xrefs:
                        continue
                    seen_xrefs.add(xref)
                    try:
                        extracted = pdf.extract_image(xref)
                    except (RuntimeError, ValueError):
                        continue
                    if not extracted or not extracted.get("image"):
                        continue
                    ext = str(extracted.get("ext", "png"))
                    zf.writestr(f"page_{page_idx + 1:03d}_img_{img_idx:02d}_xref{xref}.{ext}", extracted["image"])
                    count += 1

        if count == 0:
            if out_path.exists():
                out_path.unlink()
            raise ValidationError("该 PDF 文档中没有可提取的内嵌图片")

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/zip",
            operation="extract_images_zip",
            summary=f"已无损提取 {count} 张内嵌原图",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已成功提取 {count} 张内嵌图片并打包为 ZIP",
            document=doc_info,
            extra={"imageCount": count},
        )

    def replace_image(
        self,
        doc_id: str,
        target_xref: int,
        new_image_bytes: bytes,
        new_image_filename: str,
    ) -> OperationResult:
        """
        将 PDF 中指定 xref 的图片原地替换为新图片，严格保持原有排版坐标与缩放比例。
        """
        validate_image_upload(new_image_filename, new_image_bytes)
        source_doc, source_path = self._doc_service.get_pdf_path(doc_id)
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_图片已替换.pdf", is_output=True)

        # 统一规范为 RGB/RGBA PNG 字节流，规避 WEBP/BMP 等 PDF 不原生支持的格式报错
        pil_img = Image.open(io.BytesIO(new_image_bytes))
        if pil_img.mode not in {"RGB", "RGBA", "L"}:
            pil_img = pil_img.convert("RGB")
        norm_buf = io.BytesIO()
        pil_img.save(norm_buf, format="PNG")
        norm_bytes = norm_buf.getvalue()

        replaced = False
        with fitz.open(source_path) as pdf:
            for page in pdf:
                xrefs = {int(item[0]) for item in page.get_images(full=True)}
                if target_xref in xrefs:
                    page.replace_image(target_xref, stream=norm_bytes)
                    replaced = True
                    break

            if not replaced:
                raise ValidationError(f"未在文档中找到编号为 xref={target_xref} 的图片")

            pdf.save(out_path, garbage=4, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="replace_image",
            summary=f"已原地替换图片 (xref={target_xref})",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已成功原地替换目标图片（xref={target_xref}）",
            document=doc_info,
        )

    def standardize_pages(self, request: StandardizePagesRequest) -> OperationResult:
        """
        矢量无损统一页面尺寸：将混杂大小的扫描件/截图/合同统一居中规整为标准纸张（如 A4）。
        """
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        base_w, base_h = PAGE_PRESETS_PT[request.preset]
        margin_pt = request.marginMm * MM_TO_PT

        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_统一{request.preset}.pdf", is_output=True)

        with fitz.open(source_path) as src_pdf, fitz.open() as dst_pdf:
            target_set = set(parse_page_range(request.pageRange, src_pdf.page_count))
            for idx in range(src_pdf.page_count):
                src_rect = src_pdf[idx].rect
                if idx not in target_set:
                    dst_pdf.insert_pdf(src_pdf, from_page=idx, to_page=idx)
                    continue

                if request.orientation == "landscape":
                    tw, th = base_h, base_w
                elif request.orientation == "auto":
                    tw, th = (base_h, base_w) if src_rect.width > src_rect.height else (base_w, base_h)
                else:
                    tw, th = base_w, base_h

                new_page = dst_pdf.new_page(width=tw, height=th)
                usable = fitz.Rect(
                    margin_pt,
                    margin_pt,
                    max(margin_pt + 20.0, tw - margin_pt),
                    max(margin_pt + 20.0, th - margin_pt),
                )
                # show_pdf_page 保持纯矢量清晰度并按原纵横比居中贴合，绝不拉伸变形
                new_page.show_pdf_page(usable, src_pdf, idx, keep_proportion=True)

            # 保留原文档目录书签与基础元数据
            toc = src_pdf.get_toc(simple=True)
            if toc:
                dst_pdf.set_toc(toc)
            dst_pdf.save(out_path, garbage=4, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="standardize_pages",
            summary=f"已矢量无损统一为 {request.preset}（{len(target_set)} 页）",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已完成页面尺寸统一（目标规格：{request.preset}，共处理 {len(target_set)} 页）",
            document=doc_info,
        )

    def crop_margins(self, request: CropMarginsRequest) -> OperationResult:
        """
        智能自动去白边：通过低分辨率灰度扫描精确定位每页内容外接框并设置 CropBox。
        """
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        padding_pt = request.paddingMm * MM_TO_PT
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_自动去白边.pdf", is_output=True)

        cropped_pages = 0
        with fitz.open(source_path) as pdf:
            target_indices = parse_page_range(request.pageRange, pdf.page_count)
            for idx in target_indices:
                page = pdf[idx]
                pix = page.get_pixmap(dpi=96, colorspace=fitz.csGRAY, alpha=False)
                gray = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width)
                mask = gray < request.whiteThreshold
                ys, xs = np.where(mask)
                if ys.size == 0 or xs.size == 0:
                    continue

                scale_x = float(page.rect.width) / float(pix.width)
                scale_y = float(page.rect.height) / float(pix.height)
                x0 = max(page.rect.x0, page.rect.x0 + float(xs.min()) * scale_x - padding_pt)
                y0 = max(page.rect.y0, page.rect.y0 + float(ys.min()) * scale_y - padding_pt)
                x1 = min(page.rect.x1, page.rect.x0 + float(xs.max() + 1) * scale_x + padding_pt)
                y1 = min(page.rect.y1, page.rect.y0 + float(ys.max() + 1) * scale_y + padding_pt)

                new_box = fitz.Rect(x0, y0, x1, y1)
                if new_box.width >= 36.0 and new_box.height >= 36.0:
                    page.set_cropbox(new_box)
                    cropped_pages += 1

            pdf.save(out_path, garbage=3, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="crop_margins",
            summary=f"已智能切除 {cropped_pages} 页多余白边（保留 {request.paddingMm:.0f}mm 边距）",
            source_doc_id=source_doc.id,
        )
        return OperationResult(
            message=f"已完成智能去白边（共优化 {cropped_pages} 页）",
            document=doc_info,
            extra={"croppedPages": cropped_pages},
        )

    def compress_pdf(self, request: CompressPdfRequest) -> OperationResult:
        """
        多档位深度压缩：
        - lossless：对象去重 + 字体/图片无损流压缩；
        - balanced / strong：按目标分辨率智能降采样大图并优化 JPEG 质量，支持可选灰度化。
        """
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        orig_size = source_doc.size_bytes
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_已压缩.pdf", is_output=True)

        preset_map = {
            "lossless": (None, None),
            "balanced": (150, 75),
            "strong": (100, 55),
        }
        default_dpi, default_quality = preset_map[request.level]
        target_dpi = request.targetDpi or default_dpi
        jpeg_quality = request.jpegQuality or default_quality
        recompressed_images = 0

        with fitz.open(source_path) as pdf:
            if request.level != "lossless" and target_dpi is not None and jpeg_quality is not None:
                # 估算单张图在 A4 宽度（约 8.27 英寸）下的合理最大像素边长
                max_edge = int(target_dpi * 11.7)
                seen_xrefs: set[int] = set()
                for page in pdf:
                    for img_meta in page.get_images(full=True):
                        xref = int(img_meta[0])
                        if xref in seen_xrefs:
                            continue
                        seen_xrefs.add(xref)
                        try:
                            extracted = pdf.extract_image(xref)
                        except (RuntimeError, ValueError):
                            continue
                        raw = extracted.get("image")
                        if not raw or len(raw) < 12 * 1024:
                            # 跳过极小的图标/印章，避免画质劣化或体积反而增大
                            continue
                        try:
                            pil_img = Image.open(io.BytesIO(raw))
                            has_alpha = pil_img.mode in {"RGBA", "LA"}
                            if has_alpha:
                                # 保留带透明通道的印章/签名，避免黑底破坏观感
                                continue
                            pil_img = pil_img.convert("L" if request.grayscale else "RGB")
                            if max(pil_img.size) > max_edge:
                                pil_img.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
                            buf = io.BytesIO()
                            pil_img.save(buf, format="JPEG", quality=jpeg_quality, optimize=True)
                            new_bytes = buf.getvalue()
                            if len(new_bytes) < len(raw):
                                page.replace_image(xref, stream=new_bytes)
                                recompressed_images += 1
                        except (OSError, RuntimeError, ValueError):
                            continue

            pdf.save(
                out_path,
                garbage=4,
                deflate=True,
                deflate_images=True,
                deflate_fonts=True,
                clean=True,
            )

        new_size = out_path.stat().st_size
        saved_ratio = round(((orig_size - new_size) / max(1, orig_size)) * 100.0, 1)
        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="compress_pdf",
            summary=f"压缩完成（体积变化 {orig_size // 1024}KB → {new_size // 1024}KB，节省 {saved_ratio}%）",
            source_doc_id=source_doc.id,
            extra_meta={
                "originalSizeBytes": orig_size,
                "newSizeBytes": new_size,
                "savedPercent": saved_ratio,
                "recompressedImages": recompressed_images,
            },
        )
        return OperationResult(
            message=f"已完成 PDF 深度压缩（{orig_size // 1024} KB → {new_size // 1024} KB，节省 {saved_ratio}%）",
            document=doc_info,
            extra={
                "originalSizeBytes": orig_size,
                "newSizeBytes": new_size,
                "savedPercent": saved_ratio,
                "recompressedImages": recompressed_images,
            },
        )


editor_service = EditorService()
