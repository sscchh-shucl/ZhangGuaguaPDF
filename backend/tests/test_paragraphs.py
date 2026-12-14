"""Paragraph detection and per-line erasure on synthetic PDFs."""
import pymupdf as fitz
import pytest
from fastapi.testclient import TestClient

from app.core.fonts import resolve_chinese_font_path
from app.main import app


CHINESE = [
    "春天的阳光照进书房，小猫在窗台上睡觉，",
    "远处传来几声鸟鸣。桌上摊着一本没有读完的",
    "书，旁边放着一杯温热的茶。",
]


def sample_pdf():
    doc = fitz.open()
    page = doc.new_page(width=580, height=690)
    font = resolve_chinese_font_path("yahei")
    page.insert_font(fontname="zh", fontfile=str(font))
    page.insert_text((42, 55), "书房里的春天", fontname="zh", fontsize=21)
    for index, s in enumerate(CHINESE):
        page.insert_text((42 if index else 70, 104+index*21), s, fontname="zh", fontsize=14)
        page.insert_text((371, 104+index*21), ["A separate column with", "three lines of English", "body text."][index], fontsize=14)
    page.insert_text((284, 146), "NOTE", fontsize=8)
    page.insert_text((42, 264), "下一段有自己的位置。", fontname="zh", fontsize=14)
    for row, label in enumerate(["First separate cell", "Second separate cell"]):
        page.draw_rect((42,300+row*20,297,320+row*20), width=.6)
        page.insert_text((46,315+row*20), label, fontsize=12)
    for row, label in enumerate(["1. Apples and pears", "2. Mangoes and plums"]):
        page.insert_text((42,400+row*18), label, fontsize=12)
    doc.subset_fonts()
    return doc.tobytes(garbage=4, deflate=True)


@pytest.fixture()
def sample():
    with TestClient(app) as client:
        source = sample_pdf()
        doc = client.post("/api/documents/upload", files={"file": ("书房.pdf",source,"application/pdf")}).json()
        url = "/api/wysiwyg/" + doc["id"] + "/page/1"
        blocks = client.get(url+"/blocks").json()
        yield client, doc, blocks
        assert client.get(doc["downloadUrl"]).content == source


def test_grouping_columns_indent_grid_and_lists(sample):
    _, _, data = sample
    assert len(data["paragraphs"]) == 2
    para, english = data["paragraphs"]
    assert para["text"] == "".join(CHINESE)
    assert para["sourceStarts"] == [0, len(CHINESE[0]), len(CHINESE[0]+CHINESE[1])]
    assert para["firstIndent"] == pytest.approx(28, abs=.01)
    assert para["lineHeight"] == pytest.approx(1.5)
    assert len(para["originalRects"]) == 3
    assert english["text"] == "A separate column with three lines of English body text."


@pytest.mark.parametrize("replacement", ["改短了。", "第一行修订后的内容\n第二行继续排版\n第三行\n第四行", ""])
def test_save_paragraph_preserves_unrelated_objects(sample, replacement):
    client, doc, data = sample
    para = data["paragraphs"][0]
    req = {**para, "originalRect":para["rect"], "newText":replacement}
    r=client.post("/api/wysiwyg/apply", json={"docId":doc["id"], "textEdits":[req]})
    assert r.status_code==200, r.text
    with fitz.open(stream=client.get(r.json()["document"]["downloadUrl"]).content, filetype="pdf") as pdf:
        page=pdf[0]
        text=page.get_text()
        for s in CHINESE:
            assert s not in text
        for s in ["书房里的春天", "A separate column", "NOTE", "下一段有自己的位置。", "First separate cell", "Mangoes"]:
            assert s in text
        for i, s in enumerate(replacement.splitlines()):
            match=page.search_for(s)[0]
            assert match.x0==pytest.approx(42 if i else 70, abs=.05)
            if i:
                assert match.y0==pytest.approx(top + 21*i, abs=.05)
            else:
                top = match.y0

