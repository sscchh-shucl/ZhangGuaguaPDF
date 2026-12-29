"""验证打印选页、内容完整性，以及 Windows 驱动的横纵向切换。"""

import os
from pathlib import Path

import pymupdf as fitz
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.service.print_service import print_pdf


def sample() -> bytes:
    with fitz.open() as pdf:
        for number in range(1, 7):
            page = pdf.new_page(width=595, height=842)
            page.draw_rect(page.rect + (5, 5, -5, -5), color=(1, 0, 0), width=5)
            page.insert_text((80, 130), f"第 {number} 页", fontname="china-s", fontsize=50)
            page.draw_rect((120, 200, 440, 600), fill=(0.1, number / 7, 0.9))
            if number % 2 == 0:
                page.set_rotation(90)
        return pdf.tobytes()


def test_print_pages():
    source = sample()
    with TestClient(app) as client:
        doc = client.post("/api/documents/upload", files={"file": ("sample.pdf", source)}).json()
        url = f"/api/documents/{doc['id']}"
        try:
            for pages in [[], [0], [7], [1, 1]]:
                assert client.post(url + "/print", json=pages).status_code == 400
            assert client.post(url + "/print", json=list(range(1, 7))).content == source
            selection = [6, 3, 4]
            res = client.post(url + "/print", json=selection)
            assert res.headers["content-type"] == "application/pdf"
            with fitz.open(stream=res.content) as printed, fitz.open(stream=source) as original:
                assert len(printed) == len(selection)
                for page, index in zip(printed, selection):
                    assert page.get_pixmap().samples == original[index - 1].get_pixmap().samples
        finally:
            client.delete(url)


@pytest.mark.skipif(os.getenv("TEST_WINDOWS_PDF_PRINTER") != "1", reason="需启用 Windows 虚拟打印机")
def test_windows_print(tmp_path: Path):
    import ctypes
    from app.service.print_service import printers

    printer = "Microsoft Print to PDF"
    default = printers()["default"]
    assert printer in printers()["names"]
    src, out = tmp_path / "mixed.pdf", tmp_path / "printed.pdf"
    src.write_bytes(sample())
    selected = [1, 4, 5, 6]
    try:
        print_pdf(src, selected, printer, 1, output=out)
    finally:
        if printers()["default"] == printer and default != printer:
            ctypes.WinDLL("winspool.drv").SetDefaultPrinterW(default)
    with fitz.open(out) as pdf:
        assert len(pdf) == len(selected)
        for page, number in zip(pdf, selected):
            assert (page.rect.width > page.rect.height) == (number % 2 == 0)
            pix = page.get_pixmap()
            w, h = pix.width, pix.height
            # 四边应保留红框，中心颜色可识别页序及空白页。
            for x, y in [(5, h//2), (w-6, h//2), (w//2, 5), (w//2, h-6)]:
                r, g, b = pix.pixel(x, y)
                assert r > 200 and g < 60 and b < 60
            assert abs(pix.pixel(w//2, h//2)[1] - 255 * number / 7) < 10
