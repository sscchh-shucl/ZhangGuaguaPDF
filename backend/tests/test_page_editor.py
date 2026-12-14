"""使用合成样本验证页面编辑，避免依赖用户工作区中的文档。"""
import base64
import io

from fastapi.testclient import TestClient
import pymupdf as fitz
import pytest
from PIL import Image
from app.main import app


def picture(color):
    buf = io.BytesIO()
    Image.new("RGB", (72, 36), color).save(buf, "PNG")
    return buf.getvalue()


@pytest.fixture()
def sample():
    with fitz.open() as pdf:
        page = pdf.new_page(width=400, height=500)
        page.draw_rect((15, 25, 320, 49), color=None, fill=(.7, .8, .9))
        page.insert_text((20, 40), "EDIT ME", fontsize=12)
        page.insert_text((20, 53), "KEEP THIS", fontsize=12)
        page.insert_image((20, 100, 140, 160), stream=picture("red"))
        page.insert_image((200, 100, 320, 160), stream=picture("red"))
        page.insert_text((26, 130), "Caption", fontsize=11)
        source = pdf.tobytes()
    with TestClient(app) as client:
        doc = client.post("/api/documents/upload", files={"file": ("test.pdf", source, "application/pdf")}).json()
        url = "/api/wysiwyg/" + doc["id"] + "/page/1"
        blocks = client.get(url+"/blocks").json()
        yield client, doc["id"], url, blocks
        assert client.get(doc["downloadUrl"]).content == source


def save(client, doc_id, **changes):
    res = client.post("/api/wysiwyg/apply", json={"docId": doc_id, **changes})
    assert res.status_code == 200, res.text
    return fitz.open(stream=client.get(res.json()["document"]["downloadUrl"]).content, filetype="pdf")


def test_format_and_move_text(sample):
    client, doc_id, url, blocks = sample
    orig = blocks["textBlocks"][0]["rect"]
    clean = client.post(url+"/background", json={"scale": 1, "text": [orig]})
    assert clean.status_code == 200
    pixel = Image.open(io.BytesIO(clean.content)).getpixel((26, 36))
    assert 173 < pixel[0] < 184 and pixel[2] > 215
    change = dict(page=1, originalRect=orig, rect=[.1,.5,.9,.9], newText="中文修改\n第二行",
                  fontKey="yahei", fontSize=16, colorHex="#cc2211", bold=True, italic=True,
                  strike=True, underline=True, align="center", spacing=1.0, lineHeight=1.6)
    with save(client, doc_id, textEdits=[change]) as pdf:
        page = pdf[0]
        text = page.get_text().replace(" ", "")
        assert "EDITME" not in text and "KEEPTHIS" in text and "Caption" in text
        assert "中文修改" in text and "第二行" in text
        words = page.search_for("中文修改")
        assert words and abs((words[0].x0 + words[-1].x1) / 2 - 200) < 6
        assert len(page.get_drawings()) >= 5
        assert len(page.get_image_info()) == 2
    change.update(rect=[.1,.99,.9,1])
    r = client.post("/api/wysiwyg/apply", json={"docId": doc_id, "textEdits":[change]})
    assert r.status_code == 400


@pytest.mark.parametrize("operation", ["move", "replace", "delete"])
def test_only_selected_occurrence_changes(sample, operation):
    client, doc_id, url, blocks = sample
    box = blocks["imageBlocks"][0]["rect"]
    original = client.get(url+"/image", params=dict(zip(("x0","y0","x1","y1"),box)))
    assert Image.open(io.BytesIO(original.content)).size == (72,36)
    target = dict(page=1, rect=[.1,.5,.25,.74], rotation=90, stretch=True, opacity=.5, sourceRect=box)
    if operation == "replace":
        target["imageDataUrl"] = "data:image/png;base64,"+base64.b64encode(picture("blue")).decode()
    with save(client, doc_id, deletedImages=[{"page":1,"rect":box}],
              addedImages=[] if operation=="delete" else [target]) as pdf:
        page = pdf[0]
        assert "Caption" in page.get_text()
        pix = page.get_pixmap()
        assert pix.pixel(35,110) == (255,255,255)
        assert pix.pixel(210,110) == (255,0,0)
        if operation == "delete":
            assert len(page.get_image_info()) == 1
        else:
            assert len(page.get_image_info()) == 2
            color = pix.pixel(55,280)
            assert color[0 if operation == "move" else 2] == 255 and 120 < color[1] < 135
            assert any(im["bbox"] == pytest.approx((40,250,100,370), abs=.001) for im in page.get_image_info())
