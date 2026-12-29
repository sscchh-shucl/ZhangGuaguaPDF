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


def test_booklet_binding_and_manual_sides():
    from app.service.print_layout import PrintOptions, layout

    with fitz.open(stream=sample()) as pdf:
        pages = [1, 2, 3, 4, 5, 6]
        opt = PrintOptions(mode="booklet")
        sides = layout(pdf, pages, opt)
        assert [s.numbers for s in sides] == [[None, 1], [2, None], [6, 3], [4, 5]]
        assert all(s.width > s.height for s in sides)
        opt.binding = "right"
        opt.duplex = "front"
        assert [s.numbers for s in layout(pdf, pages, opt)] == [[1, None], [3, 6]]
        opt.duplex = "back"
        opt.reverseBack = True
        assert [s.numbers for s in layout(pdf, pages, opt)] == [[5, 4], [None, 2]]


def test_scale_tiles_and_nup():
    from app.service.print_layout import MM, PrintOptions, layout

    with fitz.open(stream=sample()) as pdf:
        half = layout(pdf, [1], PrintOptions(sizing="custom", scale=50))[0]
        assert half.placements[0][1].width == pytest.approx(297.5)
        assert not half.clipped
        assert layout(pdf, [1], PrintOptions(sizing="custom", scale=125))[0].clipped
        tiles = layout(pdf, [1], PrintOptions(mode="poster", scale=180, overlap=5))
        assert len(tiles) == 4
        clips = [tile.placements[0][2] for tile in tiles]
        assert (clips[0].x1 - clips[1].x0) * 1.8 == pytest.approx(MM * 5, abs=.01)
        assert (clips[0].y1 - clips[2].y0) * 1.8 == pytest.approx(MM * 5, abs=.01)
        assert clips[3].br == pdf[0].rect.br
        sides = layout(pdf, [6, 1, 5, 2, 3], PrintOptions(mode="multiple", nup=4))
        assert [s.numbers for s in sides] == [[6, 1, 5, 2], [3]]


def test_preview_and_pdf_share_layout():
    with TestClient(app) as client:
        doc = client.post("/api/documents/upload", files={"file": ("sample.pdf", sample())}).json()
        url = f"/api/documents/{doc['id']}"
        try:
            for mode, count in [("multiple", 2), ("booklet", 4), ("poster", 24), ("size", 6)]:
                data = {"pages": list(range(1, 7)), "options": {"mode": mode, "scale": 180}}
                preview = client.post(url + "/print-layout?side=2" if count > 2 else url + "/print-layout?side=1", json=data)
                assert preview.status_code == 200
                assert int(preview.headers["x-sides"]) == count
                output = client.post(url + "/print-layout", json=data)
                with fitz.open(stream=output.content) as pdf:
                    assert len(pdf) == count
                    image = pdf[min(count-1, 2)].get_pixmap(matrix=fitz.Matrix(1.65, 1.65))
                    assert image.samples == fitz.Pixmap(preview.content).samples
        finally:
            client.delete(url)


def test_printer_paper_selection():
    from types import SimpleNamespace
    from app.service.print_service import _configure, _paper_key

    letter = SimpleNamespace(RawKind=1, Width=850, Height=1100, PaperName="Letter")
    a4 = SimpleNamespace(RawKind=9, Width=827, Height=1169, PaperName="A4")
    area = SimpleNamespace(Left=10, Top=10, Right=820, Bottom=1090)
    settings = SimpleNamespace(IsValid=True, CanDuplex=True, PaperSizes=[letter, a4])
    default = SimpleNamespace(PaperSize=letter, PrintableArea=area)
    job = SimpleNamespace(PrinterSettings=settings, DefaultPageSettings=default)
    assert _configure(job, "first")["paper"]["key"] == _paper_key(a4)
    assert _configure(job, "first", _paper_key(letter))["paper"]["key"] == _paper_key(letter)
    settings.PaperSizes = [letter]
    settings.CanDuplex = False
    caps = _configure(job, "second")
    assert not caps["duplex"] and not caps["hasA4"]
    assert caps["paper"]["key"] == _paper_key(letter)
    with pytest.raises(ValueError):
        _configure(job, "second", _paper_key(a4))


def test_driver_paper_names():
    from types import SimpleNamespace
    from app.service.print_service import _paper_name

    def name(value):
        return _paper_name(SimpleNamespace(Width=768, Height=1063, PaperName=value))

    assert name("16 ¿ª 195x270") == "16开"
    assert name("10 ºÅÐÅ·â") == "10 号信封"
    assert name("8.5x13£¨×Ô¶¨Òå£©") == "8.5x13（自定义）"
    assert name("自定义纸张") == "自定义纸张"
    assert name("B5 (JIS)") == "B5 (JIS)"
