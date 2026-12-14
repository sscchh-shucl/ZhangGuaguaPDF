"""Verify native images, text and margins after reflow in both directions."""
import pymupdf as fitz
import pytest

from app.core.security import ValidationError
from app.schema.wysiwyg import EditableTextEdit
from app.service.flow import plan, render
from app.service.wysiwyg_service import extract_text


def sample(path):
    with fitz.open() as doc:
        for i in range(2):
            page = doc.new_page(width=400, height=450)
            page.insert_text((40,18), "Header", fontsize=9)
            page.insert_text((40,440), str(i+1), fontsize=9)
            page.insert_text((40,65), "First" if not i else "Later", fontsize=14)
            page.insert_text((40,116), f"After{i}", fontsize=14)
            pix = fitz.Pixmap(fitz.csRGB, (0,0,160,170), 0)
            pix.clear_with(120+i)
            page.insert_image(fitz.Rect(40,150,200,320), pixmap=pix)
            page.insert_text((40,367), f"Bottom{i}", fontsize=14)
        doc.save(path)


@pytest.mark.parametrize("count", [0, 3, 8, 45])
def test_flow(tmp_path, count):
    path = tmp_path/"input.pdf"
    sample(path)
    source = path.read_bytes()
    layout = plan(path, [], extract_text)
    first = next(iter(layout["fields"].values()))
    edit = EditableTextEdit(**first,newText="\n".join(f"Line{i}" for i in range(count)))
    layout = plan(path, [edit], extract_text)
    render(path, tmp_path/"result.pdf", layout, [edit])
    assert path.read_bytes() == source
    with fitz.open(tmp_path/"result.pdf") as doc:
        assert len(doc) == len(layout["pages"])
        assert len(doc) >= 3 if count >= 8 else len(doc) == 2
        texts = [line for page in doc for line in page.get_text().splitlines()
                 if line != "Header" and not line.isdecimal()]
        assert texts == [f"Line{i}" for i in range(count)]+[
            "After0","Bottom0","Later","After1","Bottom1"]
        images = [(p.number, fitz.Rect(im["bbox"])) for p in doc for im in p.get_image_info()]
        assert len(images) == 2
        assert all(abs(rect.height-170)<.1 and 25 <= rect.y0 < rect.y1 < 430 for _,rect in images)
        for page in doc:
            assert page.get_text().splitlines()[0] == "Header"
            assert page.get_text().splitlines()[-1] == str(page.number+1)
            assert abs(page.search_for("Header")[0].y0-8.325)<.1
        if not count:
            assert doc[0].search_for("Later")
            assert images[0][1].y0 < 150 and images[1][1].y0 < 150
        elif count == 3:
            assert images[0][1].y0 > 150
        else:
            assert images[0][0] > 0


def test_native_split_and_trim(tmp_path):
    path = tmp_path/"native.pdf"
    with fitz.open() as doc:
        page = doc.new_page(width=400,height=450)
        page.insert_text((40,55),"Title",fontsize=15)
        for i in range(16):
            page.insert_text((40,100+18*i),f"An intact native line {i}",fontsize=12)
        page = doc.new_page(width=400,height=450)
        page.insert_text((40,55),"Tail",fontsize=12)
        doc.save(path)
    field = next(iter(plan(path,[],extract_text)["fields"].values()))
    for words in ["","More\n"*7+"More"]:
        edit = EditableTextEdit(**field,newText=words)
        layout = plan(path,[edit],extract_text)
        render(path,tmp_path/"native_out.pdf",layout,[edit])
        with fitz.open(tmp_path/"native_out.pdf") as doc:
            assert len(doc)==(2 if words else 1)
            if words:
                assert all(p.search_for("native") for p in doc)
            assert [s for p in doc for s in p.get_text().splitlines()] == (
                words.splitlines()+[f"An intact native line {i}" for i in range(16)]+["Tail"])


def test_protect_forms(tmp_path):
    path = tmp_path/"annotated.pdf"
    with fitz.open() as doc:
        doc.new_page().add_text_annot((30,30),"Keep me")
        doc.save(path)
    with pytest.raises(ValidationError):
        plan(path,[],extract_text)


@pytest.mark.parametrize("number",["1", "- 1 -", "Page 1 of 2", "1 / 2"])
def test_join_over_footer(tmp_path, number):
    path = tmp_path/"join.pdf"
    with fitz.open() as doc:
        for i in range(2):
            p=doc.new_page(width=400,height=450)
            p.insert_text((40,19),"Header",fontsize=9)
            p.draw_line((40,402),(360,402),width=.6)
            p.insert_text((170,418),number.replace("1",str(i+1)),fontsize=9)
            if not i:
                p.insert_text((40,377),"A paragraph that continues",fontsize=14)
            else:
                p.insert_text((40,62),"on the next page.",fontsize=14)
                p.insert_text((40,110),"Separate text.",fontsize=14)
        doc.save(path)
    layout=plan(path,[],extract_text)
    head,tail,other=layout["fields"].values()
    assert layout["nextIds"][head["id"]]==tail["id"]
    edit=EditableTextEdit(**head,joinedIds=[tail["id"]],newText="A revised paragraph\nwith continuation\non another page.")
    result=plan(path,[edit],extract_text)
    assert len(result["pages"])==2
    render(path,tmp_path/"joined.pdf",result,[edit])
    with fitz.open(tmp_path/"joined.pdf") as doc:
        for i,p in enumerate(doc):
            assert p.get_text().count("Header")==1
            assert p.get_text().splitlines()[-1]==number.replace("1",str(i+1))
        assert doc[1].search_for("Separate text.")
        assert doc[1].search_for("on another page.")
        assert not doc[1].search_for("on the next page.")
    with pytest.raises(ValidationError):
        plan(path,[edit.model_copy(update={"joinedIds":[other["id"]]})],extract_text)
