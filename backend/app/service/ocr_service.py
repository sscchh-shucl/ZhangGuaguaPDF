"""
高精度中英文 OCR 服务（基于 RapidOCR / PaddleOCR ONNX 本地离线引擎）。
核心能力：
1. 生成双层可搜索 PDF：完整保留扫描原图画质，并精准叠加透明中文文本层（render_mode=3）。
2. 导出带页码与段落组织的 Markdown 或纯文本文件。
"""

from __future__ import annotations

import logging
import threading
from pathlib import Path
from typing import Any

import pymupdf as fitz
import numpy as np
from PIL import Image

from app.core.fonts import resolve_chinese_font_path
from app.core.security import ValidationError, parse_page_range
from app.repository.document_repository import DocumentRepository, document_repository
from app.schema.common import OperationResult
from app.schema.ocr_convert import OcrRequest
from app.service.document_service import DocumentService, document_service

logger = logging.getLogger(__name__)


class OcrService:
    """线程安全懒加载 RapidOCR 引擎，避免每次请求重复加载 ONNX 模型。"""

    def __init__(
        self,
        repo: DocumentRepository = document_repository,
        doc_service: DocumentService = document_service,
    ) -> None:
        self._repo = repo
        self._doc_service = doc_service
        self._engine: Any = None
        self._lock = threading.Lock()

    def is_ready(self) -> bool:
        """检查 RapidOCR 模块是否已正确安装可用。"""
        try:
            import rapidocr_onnxruntime  # noqa: F401
            return True
        except ImportError:
            return False

    def _get_engine(self) -> Any:
        """懒加载初始化 RapidOCR 实例（首次调用约需 0.5-1 秒，后续毫秒级复用）。"""
        if self._engine is not None:
            return self._engine
        with self._lock:
            if self._engine is None:
                from rapidocr_onnxruntime import RapidOCR

                logger.info("Initializing RapidOCR ONNX engine...")
                self._engine = RapidOCR()
                logger.info("RapidOCR ONNX engine initialized successfully")
        return self._engine

    def recognize_page_image(self, img_rgb: np.ndarray) -> list[dict[str, Any]]:
        """
        对单页 RGB numpy 图像执行 OCR，返回按阅读顺序排序的文本框列表。
        """
        engine = self._get_engine()
        result, _ = engine(img_rgb)
        if not result:
            return []

        items: list[dict[str, Any]] = []
        for entry in result:
            box, text, score = entry[0], str(entry[1]).strip(), float(entry[2])
            if not text:
                continue
            xs = [float(pt[0]) for pt in box]
            ys = [float(pt[1]) for pt in box]
            x0, x1 = min(xs), max(xs)
            y0, y1 = min(ys), max(ys)
            items.append(
                {
                    "text": text,
                    "score": score,
                    "x0": x0,
                    "y0": y0,
                    "x1": x1,
                    "y1": y1,
                    "height": max(1.0, y1 - y0),
                }
            )

        # 按“近似同行先按 y 分桶、同行内按 x 升序”整理阅读顺序，避免双栏或微小倾斜错序
        items.sort(key=lambda item: (round(item["y0"] / max(item["height"] * 0.6, 8.0)), item["x0"]))
        return items

    @staticmethod
    def _group_lines_to_paragraphs(items: list[dict[str, Any]]) -> list[str]:
        """
        根据相邻文本块的垂直间距与同行位置，将碎片 OCR 行聚类为自然可读的段落。
        """
        if not items:
            return []

        # 第一步：将同一水平基线附近的文本框合并为一行
        lines: list[dict[str, Any]] = []
        for item in items:
            placed = False
            for line in reversed(lines[-4:]):
                overlap_y = min(line["y1"], item["y1"]) - max(line["y0"], item["y0"])
                min_h = min(line["height"], item["height"])
                if overlap_y > min_h * 0.45:
                    line["parts"].append(item)
                    line["y0"] = min(line["y0"], item["y0"])
                    line["y1"] = max(line["y1"], item["y1"])
                    line["height"] = line["y1"] - line["y0"]
                    placed = True
                    break
            if not placed:
                lines.append(
                    {
                        "y0": item["y0"],
                        "y1": item["y1"],
                        "height": item["height"],
                        "parts": [item],
                    }
                )

        lines.sort(key=lambda ln: ln["y0"])
        rendered_lines: list[tuple[float, float, float, str]] = []
        for line in lines:
            line["parts"].sort(key=lambda p: p["x0"])
            line_text = " ".join(p["text"] for p in line["parts"]).strip()
            rendered_lines.append((line["y0"], line["y1"], line["height"], line_text))

        # 第二步：垂直间距明显大于正常行距时切分为新段落
        paragraphs: list[str] = []
        current_buf: list[str] = []
        prev_y1: float | None = None
        prev_h: float = 16.0
        for y0, y1, height, line_text in rendered_lines:
            if prev_y1 is not None and (y0 - prev_y1) > max(prev_h * 0.9, 14.0):
                if current_buf:
                    paragraphs.append("\n".join(current_buf))
                    current_buf = []
            current_buf.append(line_text)
            prev_y1 = y1
            prev_h = height
        if current_buf:
            paragraphs.append("\n".join(current_buf))

        return paragraphs

    def run_ocr(self, request: OcrRequest) -> OperationResult:
        """
        执行高精度中文 OCR：支持生成双层可搜索 PDF、Markdown 或纯文本。
        """
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        font_path = resolve_chinese_font_path(request.fontKey)
        stem = Path(source_doc.filename).stem

        total_boxes = 0
        processed_pages = 0
        skipped_pages = 0
        page_markdowns: list[str] = []
        page_plaintexts: list[str] = []

        with fitz.open(source_path) as pdf:
            target_indices = parse_page_range(request.pageRange, pdf.page_count)
            measure_font = fitz.Font(fontfile=str(font_path)) if font_path else fitz.Font("china-s")

            for idx in target_indices:
                page = pdf[idx]
                existing_text = page.get_text("text").strip()
                if request.skipExistingText and len(existing_text) >= 40:
                    skipped_pages += 1
                    page_markdowns.append(f"## 第 {idx + 1} 页\n\n{existing_text}")
                    page_plaintexts.append(f"=== 第 {idx + 1} 页 ===\n{existing_text}")
                    continue

                pix = page.get_pixmap(dpi=request.dpi, alpha=False)
                img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                items = self.recognize_page_image(np.array(img))
                processed_pages += 1
                total_boxes += len(items)

                paragraphs = self._group_lines_to_paragraphs(items)
                joined_md = "\n\n".join(paragraphs) if paragraphs else "*(本页未识别到文字)*"
                joined_txt = "\n\n".join(paragraphs)
                page_markdowns.append(f"## 第 {idx + 1} 页\n\n{joined_md}")
                page_plaintexts.append(f"=== 第 {idx + 1} 页 ===\n{joined_txt}")

                if request.mode == "searchable_pdf" and items:
                    scale_x = float(page.rect.width) / float(pix.width)
                    scale_y = float(page.rect.height) / float(pix.height)
                    font_alias = "zhocr"
                    if font_path is not None:
                        page.insert_font(fontname=font_alias, fontfile=str(font_path))
                    else:
                        font_alias = "china-s"

                    for item in items:
                        rect = fitz.Rect(
                            item["x0"] * scale_x,
                            item["y0"] * scale_y,
                            item["x1"] * scale_x,
                            item["y1"] * scale_y,
                        )
                        if rect.width <= 1.0 or rect.height <= 1.0:
                            continue

                        font_size = max(4.0, rect.height * 0.85)
                        # 按实际字宽自适应微调字号，保证透明文字层与扫描图文字边缘对齐，方便精准划词复制
                        measured_w = measure_font.text_length(item["text"], fontsize=font_size)
                        if measured_w > rect.width * 1.05 and measured_w > 0:
                            font_size = max(3.5, font_size * (rect.width / measured_w))

                        baseline = fitz.Point(rect.x0, rect.y1 - font_size * 0.12)
                        page.insert_text(
                            baseline,
                            item["text"],
                            fontname=font_alias,
                            fontsize=font_size,
                            render_mode=3,  # PDF 规范：透明不可见但可搜索、可复制
                        )

            if request.mode == "searchable_pdf":
                _, out_path, out_name = self._repo.create_file_path(f"{stem}_OCR双层可搜索.pdf", is_output=True)
                # 对嵌入的中文字体做子集化，仅保留识别出的汉字字形，避免体积暴增几十 MB
                try:
                    pdf.subset_fonts()
                except RuntimeError as exc:
                    logger.warning("Font subsetting skipped for OCR PDF: %s", exc)
                pdf.save(out_path, garbage=3, deflate=True)
                doc_info = self._doc_service.register_output_file(
                    file_path=out_path,
                    filename=out_name,
                    media_type="application/pdf",
                    operation="ocr_searchable_pdf",
                    summary=f"高精度中文 OCR 完成：识别 {processed_pages} 页，写入 {total_boxes} 处可搜索文本块",
                    source_doc_id=source_doc.id,
                    extra_meta={
                        "processedPages": processed_pages,
                        "skippedPages": skipped_pages,
                        "recognizedBoxes": total_boxes,
                    },
                )
                preview_text = "\n\n".join(page_plaintexts)[:4000]
                return OperationResult(
                    message=f"已完成双层可搜索 PDF 合成（处理 {processed_pages} 页，跳过 {skipped_pages} 页，识别 {total_boxes} 个文本块）",
                    document=doc_info,
                    extra={
                        "processedPages": processed_pages,
                        "skippedPages": skipped_pages,
                        "recognizedBoxes": total_boxes,
                        "previewText": preview_text,
                    },
                )

        if request.mode == "markdown":
            content = f"# {stem} - OCR 识别结果\n\n" + "\n\n---\n\n".join(page_markdowns)
            _, out_path, out_name = self._repo.create_file_path(f"{stem}_OCR.md", is_output=True)
            out_path.write_text(content, encoding="utf-8")
            doc_info = self._doc_service.register_output_file(
                file_path=out_path,
                filename=out_name,
                media_type="text/markdown; charset=utf-8",
                operation="ocr_markdown",
                summary=f"OCR 导出 Markdown（{processed_pages} 页，{total_boxes} 处文本块）",
                source_doc_id=source_doc.id,
            )
            return OperationResult(
                message=f"已导出 OCR Markdown 文档（共识别 {total_boxes} 个文本块）",
                document=doc_info,
                extra={"previewText": content[:5000], "recognizedBoxes": total_boxes},
            )

        if request.mode == "txt":
            content = "\n\n".join(page_plaintexts)
            _, out_path, out_name = self._repo.create_file_path(f"{stem}_OCR.txt", is_output=True)
            out_path.write_text(content, encoding="utf-8")
            doc_info = self._doc_service.register_output_file(
                file_path=out_path,
                filename=out_name,
                media_type="text/plain; charset=utf-8",
                operation="ocr_txt",
                summary=f"OCR 导出纯文本（{processed_pages} 页，{total_boxes} 处文本块）",
                source_doc_id=source_doc.id,
            )
            return OperationResult(
                message=f"已导出 OCR 纯文本（共识别 {total_boxes} 个文本块）",
                document=doc_info,
                extra={"previewText": content[:5000], "recognizedBoxes": total_boxes},
            )

        raise ValidationError(f"Unsupported OCR mode: {request.mode}")


ocr_service = OcrService()
