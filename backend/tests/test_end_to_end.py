"""
张瓜瓜PDF 端到端全功能自动化验证测试套件。
构造包含真实中文字体、图片、表格线、勾选框、多级标题与纯扫描图的 PDF 样张，
完整跑通全部后端 API 与核心算法并校验产出文档的实际内部结构。
"""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

import pymupdf as fitz
import pytest
from docx import Document as WordDocument
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont

from app.core.fonts import resolve_chinese_font_path
from app.main import app


@pytest.fixture(scope="module")
def client() -> TestClient:
    """提供 FastAPI TestClient，测试结束后清理工作区临时文件。"""
    with TestClient(app) as test_client:
        test_client.delete("/api/documents")
        yield test_client
        test_client.delete("/api/documents")


def _make_sample_chinese_office_pdf() -> bytes:
    """
    构造一份 3 页综合中文办公测试 PDF：
    - 第 1 页：多级中文标题、正文、表单填写下划线、勾选方框与内嵌大图（用于验证目录/表单/文字替换/图片替换/压缩）
    - 第 2 页：二级章节与另一尺寸（宽页，用于验证统一 A4 与智能骑缝章）
    - 第 3 页：带较大白边的内容页（用于验证自动去白边）
    """
    font_path = resolve_chinese_font_path("yahei")
    font_alias = "zh" if font_path else "china-s"
    doc = fitz.open()

    # 第 1 页
    p1 = doc.new_page(width=595, height=842)
    if font_path:
        p1.insert_font(fontname=font_alias, fontfile=str(font_path))

    p1.insert_text((72, 90), "第一章 项目合作协议", fontname=font_alias, fontsize=20)
    p1.insert_text((72, 130), "1.1 基本信息登记", fontname=font_alias, fontsize=14)
    p1.insert_text((72, 165), "甲方公司：旧公司名称有限公司", fontname=font_alias, fontsize=11)
    p1.insert_text((72, 195), "申请人姓名：______________    联系电话：______________", fontname=font_alias, fontsize=11)
    p1.insert_text((72, 225), "付款方式：□ 银行转账    □ 电子承兑", fontname=font_alias, fontsize=11)

    # 插入一张大尺寸彩色合成位图，用于验证图片列出、提取、替换和压缩瘦身
    img = Image.new("RGB", (900, 500), (235, 242, 255))
    draw = ImageDraw.Draw(img)
    for x in range(0, 900, 15):
        draw.line([(x, 0), (x, 500)], fill=(30 + (x % 180), 100, 210), width=4)
    draw.rectangle([120, 100, 780, 400], fill=(45, 110, 220))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    p1.insert_image(fitz.Rect(72, 270, 500, 510), stream=buf.getvalue())

    # 第 2 页（横向宽页，测试尺寸混杂标准化）
    p2 = doc.new_page(width=842, height=595)
    if font_path:
        p2.insert_font(fontname=font_alias, fontfile=str(font_path))
    p2.insert_text((72, 90), "第二章 交付与验收标准", fontname=font_alias, fontsize=20)
    p2.insert_text((72, 130), "2.1 验收清单说明", fontname=font_alias, fontsize=14)
    p2.insert_text((72, 170), "本协议自双方加盖骑缝章之日起正式生效。", fontname=font_alias, fontsize=11)

    # 第 3 页（超大白边页面）
    p3 = doc.new_page(width=595, height=842)
    if font_path:
        p3.insert_font(fontname=font_alias, fontfile=str(font_path))
    p3.insert_text((180, 380), "第三章 附则说明", fontname=font_alias, fontsize=18)
    p3.insert_text((180, 420), "居中正文内容区域，四周存在大面积空白。", fontname=font_alias, fontsize=11)

    doc.subset_fonts()
    data = doc.tobytes(garbage=3, deflate=True)
    doc.close()
    return data


def _make_sample_scanned_pdf() -> bytes:
    """
    构造一份纯图像扫描件 PDF（内部零文字层），绘制清晰中文文字图片，
    用于实测 RapidOCR 双层可搜索 PDF 合成与扫描件 OCR 转 Word。
    """
    img = Image.new("RGB", (1000, 500), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    font_path = resolve_chinese_font_path("yahei")
    font = ImageFont.truetype(str(font_path), 42) if font_path else ImageFont.load_default()
    draw.text((80, 90), "合同扫描件测试文档", fill=(20, 20, 20), font=font)
    draw.text((80, 190), "本地离线高精度中文识别验证通过", fill=(20, 20, 20), font=font)
    draw.text((80, 290), "编号：2026-PDF-STUDIO", fill=(20, 20, 20), font=font)

    img_buf = io.BytesIO()
    img.save(img_buf, format="PNG")

    doc = fitz.open()
    page = doc.new_page(width=595, height=300)
    page.insert_image(page.rect, stream=img_buf.getvalue())
    doc.subset_fonts()
    data = doc.tobytes(garbage=3, deflate=True)
    doc.close()
    return data


def test_health_and_security_guards(client: TestClient) -> None:
    """验证健康检查、前端托管可用性及恶意文件拦截安全校验。"""
    resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["ocrEngineReady"] is True
    assert len(body["availableFonts"]) >= 1

    # 验证单进程托管的编译后 React 首页正常可访问
    home = client.get("/")
    assert home.status_code == 200
    assert body["appName"] == "张瓜瓜PDF"
    assert f"<title>{body['appName']}</title>" in home.text
    assert client.get("/guagua.png").content.startswith(b"\x89PNG")

    # 非 PDF 伪造文件必须被安全校验拒绝
    bad_upload = client.post(
        "/api/documents/upload",
        files={"file": ("evil.pdf", b"not a real pdf binary", "application/pdf")},
    )
    assert bad_upload.status_code == 400

    # 非法路径穿越 doc_id 必须返回 400
    bad_id = client.get("/api/documents/..%2F..%2Fetc")
    assert bad_id.status_code in {400, 404}


def test_full_office_forms_editor_and_convert_pipeline(client: TestClient) -> None:
    """端到端验证办公增强、智能表单、文字替换、图片替换、尺寸/白边/压缩与转 Word 全流程。"""
    pdf_bytes = _make_sample_chinese_office_pdf()
    up = client.post(
        "/api/documents/upload",
        files={"file": ("综合测试合同.pdf", pdf_bytes, "application/pdf")},
    )
    assert up.status_code == 200, up.text
    doc_info = up.json()
    doc_id = doc_info["id"]
    assert doc_info["pageCount"] == 3

    # 1. 页面预览 PNG 渲染
    preview = client.get(f"/api/documents/{doc_id}/preview/1?scale=1.0")
    assert preview.status_code == 200
    assert preview.content.startswith(b"\x89PNG")

    # 1.5 专业 PDF 阅读器：全页尺寸大纲、透明文本层、全文搜索定位、交互批注保存与快捷旋转
    rmeta = client.get(f"/api/reader/{doc_id}/meta")
    assert rmeta.status_code == 200
    assert rmeta.json()["pageCount"] == 3

    tlayer = client.get(f"/api/reader/{doc_id}/page/1/text-layer")
    assert tlayer.status_code == 200
    assert any("项目合作协议" in item["text"] for item in tlayer.json()["items"])

    rsearch = client.post("/api/reader/search", json={"docId": doc_id, "query": "项目合作协议", "caseSensitive": False})
    assert rsearch.status_code == 200
    assert rsearch.json()["total"] >= 1

    rannot = client.post(
        "/api/reader/annotate",
        json={
            "docId": doc_id,
            "fontKey": "yahei",
            "annotations": [
                {"type": "highlight", "page": 1, "colorHex": "#FACC15", "opacity": 0.4, "rect": [0.1, 0.1, 0.4, 0.15]},
                {"type": "arrow", "page": 1, "colorHex": "#EF4444", "opacity": 0.9, "strokeWidth": 2.0, "points": [[0.2, 0.2], [0.4, 0.25]]},
                {"type": "text", "page": 1, "colorHex": "#DC2626", "rect": [0.5, 0.1, 0.8, 0.2], "text": "中文批注核对无误"},
            ],
        },
    )
    assert rannot.status_code == 200, rannot.text
    annot_pdf = client.get(rannot.json()["document"]["downloadUrl"]).content
    with fitz.open(stream=annot_pdf, filetype="pdf") as apdf:
        assert "中文批注核对无误" in apdf[0].get_text("text")

    rrot = client.post("/api/reader/rotate-page", json={"docId": doc_id, "page": 1, "angle": 90})
    assert rrot.status_code == 200

    # 2. 在线生成标准中文圆形印章 + 智能骑缝章 + 定点盖章
    seal_png = client.post(
        "/api/office/generate-seal",
        json={"companyName": "星辰测试科技有限公司", "centerText": "合同专用章"},
    )
    assert seal_png.status_code == 200
    assert seal_png.content.startswith(b"\x89PNG")

    cross_seal = client.post(
        "/api/office/cross-page-seal",
        data={"docId": doc_id, "companyName": "星辰测试科技有限公司", "edge": "right"},
    )
    assert cross_seal.status_code == 200, cross_seal.text
    assert cross_seal.json()["extra"]["stampedPages"] == 3

    stamp = client.post(
        "/api/office/page-stamp",
        data={"docId": doc_id, "xRatio": "0.75", "yRatio": "0.8", "pageRange": "1"},
        files={"sealFile": ("seal.png", seal_png.content, "image/png")},
    )
    assert stamp.status_code == 200, stamp.text

    # 3. 中文防乱码矢量水印
    wm = client.post(
        "/api/office/watermark",
        json={"docId": doc_id, "text": "内部机密 · 严禁外传", "layout": "tile"},
    )
    assert wm.status_code == 200, wm.text

    # 4. 智能识别中文多级目录并写入 PDF
    bm_detect = client.post(
        "/api/office/bookmarks/auto-detect",
        json={"docId": doc_id, "maxLevel": 3, "applyImmediately": True},
    )
    assert bm_detect.status_code == 200, bm_detect.text
    bookmarks = bm_detect.json()["extra"]["bookmarks"]
    assert len(bookmarks) >= 3
    bm_doc_id = bm_detect.json()["document"]["id"]
    bm_read = client.get(f"/api/office/bookmarks/{bm_doc_id}")
    assert bm_read.status_code == 200
    assert len(bm_read.json()["bookmarks"]) >= 3

    # 5. 智能表单域自动检测 -> 生成 AcroForm -> 在线填写并扁平化 -> 导出 CSV
    form_detect = client.post("/api/forms/detect", json={"docId": doc_id, "minLineWidth": 35})
    assert form_detect.status_code == 200, form_detect.text
    detected_fields = form_detect.json()["extra"]["fields"]
    assert len(detected_fields) >= 3

    form_apply = client.post(
        "/api/forms/apply",
        json={"docId": doc_id, "fields": detected_fields, "clearExisting": False},
    )
    assert form_apply.status_code == 200, form_apply.text
    form_pdf_id = form_apply.json()["document"]["id"]

    existing = client.get(f"/api/forms/{form_pdf_id}/fields").json()["fields"]
    assert len(existing) == len(detected_fields)

    fill_values = {
        f["name"]: (True if f["fieldType"] == "checkbox" else "张三测试")
        for f in existing
    }
    filled = client.post(
        "/api/forms/fill",
        json={"docId": form_pdf_id, "values": fill_values, "flatten": True},
    )
    assert filled.status_code == 200, filled.text
    filled_dl = client.get(filled.json()["document"]["downloadUrl"])
    with fitz.open(stream=filled_dl.content, filetype="pdf") as fpdf:
        assert "张三测试" in fpdf[0].get_text("text")

    exported_csv = client.post(f"/api/forms/{form_pdf_id}/export?fmt=csv")
    assert exported_csv.status_code == 200
    csv_bytes = client.get(exported_csv.json()["document"]["downloadUrl"]).content
    assert csv_bytes.startswith(b"\xef\xbb\xbf")  # 校验 UTF-8 BOM 防止 Excel 乱码

    # 6. 局部文字查找与真删除替换
    search = client.post("/api/editor/search-text", json={"docId": doc_id, "query": "旧公司名称"})
    assert search.status_code == 200
    assert search.json()["extra"]["totalMatches"] >= 1

    replace = client.post(
        "/api/editor/replace-text",
        json={"docId": doc_id, "searchText": "旧公司名称", "replaceText": "新星际科技"},
    )
    assert replace.status_code == 200, replace.text
    rep_bytes = client.get(replace.json()["document"]["downloadUrl"]).content
    with fitz.open(stream=rep_bytes, filetype="pdf") as rpdf:
        page1_txt = rpdf[0].get_text("text")
        assert "旧公司名称" not in page1_txt
        assert "新星际科技" in page1_txt

    # 7. 内嵌图片列出、ZIP 打包提取与原地无损替换
    imgs = client.get(f"/api/editor/{doc_id}/images").json()["images"]
    assert len(imgs) >= 1
    target_xref = imgs[0]["xref"]

    zip_res = client.post(f"/api/editor/{doc_id}/images/extract-zip")
    assert zip_res.status_code == 200
    zip_bytes = client.get(zip_res.json()["document"]["downloadUrl"]).content
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        assert len(zf.namelist()) >= 1

    rep_img_buf = io.BytesIO()
    Image.new("RGB", (200, 100), (16, 185, 129)).save(rep_img_buf, format="PNG")
    rep_img = client.post(
        "/api/editor/replace-image",
        data={"docId": doc_id, "targetXref": str(target_xref)},
        files={"imageFile": ("green.png", rep_img_buf.getvalue(), "image/png")},
    )
    assert rep_img.status_code == 200, rep_img.text

    # 8. 统一页面尺寸 A4、智能去白边与深度压缩
    std = client.post(
        "/api/editor/standardize-pages",
        json={"docId": doc_id, "preset": "A4", "orientation": "portrait", "marginMm": 6},
    )
    assert std.status_code == 200
    std_bytes = client.get(std.json()["document"]["downloadUrl"]).content
    with fitz.open(stream=std_bytes, filetype="pdf") as spdf:
        # 原第 2 页为横向 842x595，统一后应变为纵向 A4 (~595x842)
        assert abs(spdf[1].rect.width - 595.28) < 2.0
        assert abs(spdf[1].rect.height - 841.89) < 2.0

    crop = client.post("/api/editor/crop-margins", json={"docId": doc_id, "paddingMm": 4})
    assert crop.status_code == 200
    crop_bytes = client.get(crop.json()["document"]["downloadUrl"]).content
    with fitz.open(stream=crop_bytes, filetype="pdf") as cpdf:
        # 第 3 页四周大白边被有效裁小
        assert cpdf[2].rect.height < 600

    comp = client.post("/api/editor/compress", json={"docId": doc_id, "level": "strong", "grayscale": False})
    assert comp.status_code == 200

    # 9. 高保真转 Word（电子版直解析）与清理重构
    word_res = client.post(
        "/api/convert/pdf-to-word",
        json={"docId": doc_id, "strategy": "direct", "pageRange": "1-2"},
    )
    assert word_res.status_code == 200, word_res.text
    docx_bytes = client.get(word_res.json()["document"]["downloadUrl"]).content
    parsed_docx = WordDocument(io.BytesIO(docx_bytes))
    full_docx_text = "\n".join(p.text for p in parsed_docx.paragraphs)
    assert "项目合作协议" in full_docx_text

    clean = client.post("/api/convert/cleanup", json={"docId": doc_id})
    assert clean.status_code == 200

    # 10. Stirling-PDF 探测、多文档合并与 AES-256 加密
    st_status = client.get("/api/stirling/status")
    assert st_status.status_code == 200
    assert st_status.json()["msiInstallerFound"] is True

    merged = client.post(
        "/api/stirling/merge",
        json={"docIds": [doc_id, bm_doc_id], "outputName": "合并验收.pdf"},
    )
    assert merged.status_code == 200
    assert merged.json()["document"]["pageCount"] == 6

    enc = client.post(
        "/api/stirling/encrypt",
        json={"docId": doc_id, "userPassword": "secret123", "ownerPassword": ""},
    )
    assert enc.status_code == 200
    enc_bytes = client.get(enc.json()["document"]["downloadUrl"]).content
    with fitz.open(stream=enc_bytes, filetype="pdf") as epdf:
        assert bool(epdf.needs_pass) is True
        assert epdf.authenticate("secret123") > 0

    # 验证字体子集化生效，替换文字后的 PDF 不应暴增至几十 MB
    assert len(rep_bytes) < 2 * 1024 * 1024


def test_scanned_pdf_chinese_ocr_and_ocr_to_word(client: TestClient) -> None:
    """实测纯扫描件 PDF：高精度中文 RapidOCR 双层可搜索合成 + 自动 OCR 转可编辑 Word。"""
    scanned_bytes = _make_sample_scanned_pdf()
    up = client.post(
        "/api/documents/upload",
        files={"file": ("纯扫描件测试.pdf", scanned_bytes, "application/pdf")},
    )
    assert up.status_code == 200, up.text
    doc_info = up.json()
    assert doc_info["metadata"]["isLikelyScanned"] is True
    doc_id = doc_info["id"]

    # 双层可搜索 PDF 合成
    ocr_res = client.post(
        "/api/ocr/run",
        json={"docId": doc_id, "mode": "searchable_pdf", "dpi": 200},
    )
    assert ocr_res.status_code == 200, ocr_res.text
    assert ocr_res.json()["extra"]["recognizedBoxes"] >= 2
    ocr_pdf_bytes = client.get(ocr_res.json()["document"]["downloadUrl"]).content
    with fitz.open(stream=ocr_pdf_bytes, filetype="pdf") as opdf:
        extracted = opdf[0].get_text("text")
        assert "扫描件" in extracted or "中文识别" in extracted

    # 扫描件 auto 策略自动转可编辑 Word
    auto_word = client.post(
        "/api/convert/pdf-to-word",
        json={"docId": doc_id, "strategy": "auto"},
    )
    assert auto_word.status_code == 200, auto_word.text
    assert auto_word.json()["extra"]["strategyUsed"] == "ocr_docx"
    docx_bytes = client.get(auto_word.json()["document"]["downloadUrl"]).content
    parsed_docx = WordDocument(io.BytesIO(docx_bytes))
    joined = "\n".join(p.text for p in parsed_docx.paragraphs)
    assert "扫描件" in joined or "中文识别" in joined


def test_v2_acrobat_organize_wysiwyg_redact_excel_compare_and_decrypt(client: TestClient) -> None:
    """全面验收 v2.0 新增的 Acrobat 核心能力：组织页面、页眉页脚、所见即所得改字与签名、密文脱敏、多图合PDF、表格转Excel、两份PDF视觉对比与解密。"""
    import base64
    from openpyxl import load_workbook

    font_path = resolve_chinese_font_path("yahei")
    font_alias = "zh" if font_path else "china-s"

    # 构造带真实表格与隐私手机号的 2 页文档
    doc = fitz.open()
    p1 = doc.new_page(width=595, height=842)
    if font_path:
        p1.insert_font(fontname=font_alias, fontfile=str(font_path))
    p1.insert_text((72, 80), "报价明细与联系人信息", fontname=font_alias, fontsize=16)
    p1.insert_text((72, 115), "联系电话：13812345678  联系邮箱：test@example.com", fontname=font_alias, fontsize=11)
    p1.insert_text((72, 145), "原始合同金额：人民币五万元整", fontname=font_alias, fontsize=11)

    # 绘制标准 3x2 网格表格，验证 find_tables() 提取导出真 Excel (.xlsx)
    sh = p1.new_shape()
    xs = [72, 240, 400, 520]
    ys = [190, 225, 260, 295]
    for y in ys:
        sh.draw_line((xs[0], y), (xs[-1], y))
    for x in xs:
        sh.draw_line((x, ys[0]), (x, ys[-1]))
    sh.finish(color=(0, 0, 0), width=1.0)
    sh.commit()
    p1.insert_text((82, 212), "项目名称", fontname=font_alias, fontsize=10)
    p1.insert_text((250, 212), "数量", fontname=font_alias, fontsize=10)
    p1.insert_text((410, 212), "金额", fontname=font_alias, fontsize=10)
    p1.insert_text((82, 247), "软件许可", fontname=font_alias, fontsize=10)
    p1.insert_text((250, 247), "1", fontname=font_alias, fontsize=10)
    p1.insert_text((410, 247), "50000", fontname=font_alias, fontsize=10)
    p1.insert_text((82, 282), "技术支持", fontname=font_alias, fontsize=10)
    p1.insert_text((250, 282), "2", fontname=font_alias, fontsize=10)
    p1.insert_text((410, 282), "10000", fontname=font_alias, fontsize=10)

    p2 = doc.new_page(width=595, height=842)
    if font_path:
        p2.insert_font(fontname=font_alias, fontfile=str(font_path))
    p2.insert_text((72, 90), "第二页 补充条款", fontname=font_alias, fontsize=15)

    doc.subset_fonts()
    raw_pdf = doc.tobytes(garbage=3, deflate=True)
    doc.close()

    up = client.post("/api/documents/upload", files={"file": ("v2_报价单.pdf", raw_pdf, "application/pdf")})
    assert up.status_code == 200, up.text
    doc_id = up.json()["id"]

    # 1. 组织页面：颠倒顺序 + 旋转第1页 + 插入1页空白页 -> 共 3 页
    org = client.post(
        "/api/organize/apply",
        json={
            "docId": doc_id,
            "plan": [
                {"sourcePage": 2, "rotateDelta": 0},
                {"sourcePage": 1, "rotateDelta": 90},
                {"sourcePage": None, "rotateDelta": 0},
            ],
        },
    )
    assert org.status_code == 200, org.text
    assert org.json()["document"]["pageCount"] == 3

    # 提取单页与拆分 ZIP
    ext = client.post("/api/organize/extract", json={"docId": doc_id, "pages": [1]})
    assert ext.status_code == 200 and ext.json()["document"]["pageCount"] == 1
    spl = client.post("/api/organize/split", json={"docId": doc_id, "mode": "single"})
    assert spl.status_code == 200 and spl.json()["extra"]["chunkCount"] == 2

    # 中文页眉页脚与页码
    hf = client.post("/api/organize/header-footer", json={"docId": doc_id, "footerCenter": "第 {page} 页 / 共 {total} 页"})
    assert hf.status_code == 200, hf.text
    hf_bytes = client.get(hf.json()["document"]["downloadUrl"]).content
    with fitz.open(stream=hf_bytes, filetype="pdf") as hfpdf:
        assert "第 1 页 / 共 2 页" in hfpdf[0].get_text("text").replace("\xa0", " ")

    # 2. 所见即所得编辑 PDF：拉取可编辑文本块 -> 原地修改金额 + 新增点击填字 + 叠加手写签名图片
    blocks = client.get(f"/api/wysiwyg/{doc_id}/page/1/blocks")
    assert blocks.status_code == 200
    tblocks = blocks.json()["textBlocks"]
    amount_block = next(b for b in tblocks if "五万元整" in b["text"])

    sig_buf = io.BytesIO()
    Image.new("RGBA", (180, 60), (20, 40, 180, 220)).save(sig_buf, format="PNG")
    sig_data_url = "data:image/png;base64," + base64.b64encode(sig_buf.getvalue()).decode("ascii")

    wedit = client.post(
        "/api/wysiwyg/apply",
        json={
            "docId": doc_id,
            "textEdits": [
                {
                    "page": 1,
                    "originalRect": amount_block["rect"],
                    "newText": "修订合同金额：人民币八万元整",
                    "fontSize": 11,
                    "colorHex": "#DC2626",
                    "fontKey": "yahei",
                }
            ],
            "addedTexts": [
                {
                    "page": 1,
                    "rect": [0.12, 0.42, 0.55, 0.5],
                    "text": "签署日期：2026-12-13 ✓",
                    "fontSize": 12,
                    "colorHex": "#059669",
                    "fontKey": "yahei",
                }
            ],
            "addedImages": [
                {
                    "page": 1,
                    "rect": [0.6, 0.42, 0.85, 0.5],
                    "imageDataUrl": sig_data_url,
                    "opacity": 0.95,
                }
            ],
            "deletedImages": [],
        },
    )
    assert wedit.status_code == 200, wedit.text
    edited_doc_id = wedit.json()["document"]["id"]
    edited_bytes = client.get(wedit.json()["document"]["downloadUrl"]).content
    with fitz.open(stream=edited_bytes, filetype="pdf") as epdf:
        txt = epdf[0].get_text("text")
        assert "五万元整" not in txt
        assert "八万元整" in txt
        assert "签署日期" in txt
        assert "✓" in txt

    # 3. 永久物理密文涂黑（手机号正则一键脱敏 + 手动框选）
    red = client.post(
        "/api/wysiwyg/redact",
        json={
            "docId": doc_id,
            "boxes": [{"page": 2, "rect": [0.1, 0.1, 0.4, 0.16], "overlayText": ""}],
            "keywords": [],
            "presets": ["cn_phone", "email"],
            "fillColorHex": "#000000",
            "redactImagePixels": True,
        },
    )
    assert red.status_code == 200, red.text
    red_bytes = client.get(red.json()["document"]["downloadUrl"]).content
    with fitz.open(stream=red_bytes, filetype="pdf") as rpdf:
        p1_txt = rpdf[0].get_text("text")
        assert "13812345678" not in p1_txt
        assert "test@example.com" not in p1_txt

    # 4. PDF 表格识别导出真实 Excel (.xlsx)
    xlsx_res = client.post("/api/pro/extract-tables", json={"docId": doc_id, "outputFormat": "xlsx"})
    assert xlsx_res.status_code == 200, xlsx_res.text
    xlsx_bytes = client.get(xlsx_res.json()["document"]["downloadUrl"]).content
    wb = load_workbook(io.BytesIO(xlsx_bytes))
    ws = wb.active
    flat_vals = [str(cell.value or "") for row in ws.iter_rows() for cell in row]
    assert any("软件许可" in v for v in flat_vals)

    # 5. 两份 PDF 视觉红框与文本差异对比（原版 vs 编辑后新版）
    cmp_res = client.post("/api/pro/compare", json={"leftDocId": doc_id, "rightDocId": edited_doc_id, "dpi": 96})
    assert cmp_res.status_code == 200, cmp_res.text
    assert cmp_res.json()["extra"]["changedPages"] >= 1

    # 6. 多图合成 PDF & PDF 逐页转高清图 ZIP
    img1 = io.BytesIO()
    Image.new("RGB", (400, 300), (37, 99, 235)).save(img1, format="PNG")
    img2 = io.BytesIO()
    Image.new("RGB", (300, 400), (16, 185, 129)).save(img2, format="JPEG")
    i2p = client.post(
        "/api/pro/images-to-pdf",
        data={"fitA4": "true", "outputName": "合成图.pdf"},
        files=[
            ("files", ("a.png", img1.getvalue(), "image/png")),
            ("files", ("b.jpg", img2.getvalue(), "image/jpeg")),
        ],
    )
    assert i2p.status_code == 200 and i2p.json()["document"]["pageCount"] == 2

    p2i = client.post("/api/pro/pdf-to-images", json={"docId": doc_id, "imageFormat": "jpg", "dpi": 120})
    assert p2i.status_code == 200

    # 7. 文档属性读取/修改 + 加密后密码解密闭环
    pr = client.post(
        "/api/pro/properties",
        json={"docId": doc_id, "title": "2026年度正式报价", "author": "测试作者", "subject": "商务", "keywords": "PDF"},
    )
    assert pr.status_code == 200
    pr_doc_id = pr.json()["document"]["id"]
    pr_read = client.get(f"/api/pro/properties/{pr_doc_id}").json()
    assert pr_read["title"] == "2026年度正式报价"

    enc = client.post("/api/stirling/encrypt", json={"docId": doc_id, "userPassword": "pass888", "ownerPassword": ""})
    enc_bytes = client.get(enc.json()["document"]["downloadUrl"]).content
    dec = client.post(
        "/api/pro/decrypt",
        data={"password": "pass888"},
        files={"file": ("locked.pdf", enc_bytes, "application/pdf")},
    )
    assert dec.status_code == 200, dec.text
    assert dec.json()["document"]["pageCount"] == 2
