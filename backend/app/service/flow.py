"""Single-column page flow. Keep native material as horizontal PDF strips."""
from __future__ import annotations

import re
from collections import Counter
from functools import lru_cache
from statistics import median

import pymupdf as fitz

from app.core.security import ValidationError
from app.service.page_edit import write_text


_NUMBER = re.compile(
    r"[-–—·(（ ]*(?:(?:第|page|p\.)\s*)?\d+(?:\s*页)?"
    r"(?:\s*[,，/／]?\s*(?:共|of|/|／)\s*\d+\s*页?)?[-–—·)） ]*", re.I)


def _number(t):
    return (t["rect"][3] < .14 or t["rect"][1] > .86) and _NUMBER.fullmatch(t["text"])


def _bands(page, extract):
    lines, groups, skipped = extract(page)
    if skipped:
        raise ValidationError("文档包含竖排或旋转文字，请使用固定版式编辑")
    # A printed page number can be grouped with the last line by the line detector.
    numbers = {t["id"] for t in lines if _number(t)}
    if numbers:
        from app.service.paragraphs import paragraphs
        groups = paragraphs(page, [t for t in lines if t["id"] not in numbers])
    used = {key for group in groups for key in group["sourceIds"]}
    h = page.rect.height
    boxes = [(t["rect"][1]*h, t["rect"][3]*h, t)
             for t in groups + lines if t["id"] not in used]
    for image in page.get_image_info():
        r = fitz.Rect(image["bbox"]) & page.rect
        if not r.is_empty:
            boxes.append((r.y0, r.y1, None))
    for path in page.get_drawings():
        r = fitz.Rect(path["rect"])
        if path.get("type") == "f" and path.get("fill") == (1,1,1) and r.contains(page.rect):
            continue  # the output sheet already has a white background
        gap = max(.6, (path.get("width") or 0)/2)
        r = (r + (-gap, -gap, gap, gap)) & page.rect
        if not r.is_empty:
            boxes.append((r.y0, r.y1, None))
    # Overlapping graphics, columns and tables travel as one indivisible block.
    rows = []
    for a, b, field in sorted(boxes, key=lambda x: x[0]):
        if b <= a:
            continue
        if rows and a < rows[-1]["bottom"]:
            prev = rows[-1]
            if field and prev["field"] and prev["bottom"]-a < min(3, field["fontSize"]*.2):
                a = prev["bottom"] = (a+prev["bottom"])/2
            else:
                prev["bottom"] = max(prev["bottom"], b)
                prev["field"] = None
                continue
        rows.append(dict(src=page.number+1, top=a, bottom=b, field=field,
                         id=f"s{page.number+1}_{len(rows)}"))
    return rows


def _edge(row, height):
    t = row["field"]
    if t and "originalRects" not in t:
        if row["bottom"] < .115*height or row["top"] > .885*height:
            return re.sub(r"\d+", "#", t["text"]).strip()
    return ""


@lru_cache(maxsize=3)
def _analyze(path, stamp, extract):
    with fitz.open(path) as pdf:
        w, h = pdf[0].rect.width, pdf[0].rect.height
        sheets = []
        for page in pdf:
            if page.rotation or abs(w-page.rect.width) > .1 or abs(h-page.rect.height) > .1:
                raise ValidationError("跨页重排需要同尺寸、无旋转的页面，请使用固定版式编辑")
            if page.first_widget or page.first_annot or page.get_links():
                raise ValidationError("为保留表单、批注和链接，请使用固定版式编辑")
            sheets.append(_bands(page, extract))
    edges = Counter(key for sheet in sheets for key in set(_edge(r,h) for r in sheet) if key)
    templates, bodies, fields = [], [], {}
    header, footer = 0, h
    for sheet in sheets:
        fixed, body = [], []
        for row in sheet:
            a, b, t = row["top"], row["bottom"], row["field"]
            label = _edge(row, h)
            repeated = label and edges[label] >= max(2, len(sheets)*.5)
            page_no = t and "originalRects" not in t and _number(t)
            margin_rule = not t and b-a <= 3 and (b < .12*h or a > .88*h)
            if b < .055*h or a > .945*h or repeated or page_no or margin_rule:
                fixed.append({**row, "field": None, "y": a, "number": bool(page_no),
                              "digits": t if page_no and t["text"].isdecimal() else None})
                if b < h/2:
                    header = max(header, b+5)
                else:
                    footer = min(footer, a-5)
                continue
            if t and 1 <= t["fontSize"] <= 288:
                rect = list(t["rect"])
                if "originalRects" not in t:
                    rect[2] = max(rect[2], 1-min(.1, max(.045,rect[0])))
                fields[t["id"]] = dict({"lineHeight": 1.25}, **t, kind="text", fixedWidth=True,
                                       originalRect=t["rect"], spacing=0, align="left")
                fields[t["id"]]["rect"] = rect
                row["id"] = t["id"]
            body.append({k:v for k,v in row.items() if k != "field"})
        templates.append(fixed)
        bodies.append(body)
    if not fields:
        raise ValidationError("未找到可独立重排的横排正文。扫描件请先做文字识别，复杂版面请使用固定版式编辑")
    starts = [body[0]["top"] for body in bodies if body]
    ends = [body[-1]["bottom"] for body in bodies if body]
    upper = max(header, min(.1*h, median(starts)))
    lower = min(footer, max(h-min(.08*h, upper), max(ends)))
    return w, h, bodies, templates, fields, upper, lower


def plan(path, edits, extract):
    stat = path.stat()
    w,h,bodies,templates,fields,upper,lower = _analyze(path, (stat.st_mtime_ns,stat.st_size), extract)
    changed = {e.id:e for e in edits}
    if len(changed) != len(edits) or any(e.id not in fields or fields[e.id]["page"] != e.page for e in edits):
        raise ValidationError("原文已变化，请重新打开文档后再编辑")
    # Only consecutive body fields may share an edit. A blank page, a table or
    # an image breaks the chain. Fixed page furniture never enters this order.
    order = [r["id"] for body in bodies for r in (body or [{"id":None}])]
    next_ids = {a:b for a,b in zip(order, order[1:]) if a in fields and b in fields}
    consumed = set()
    for edit in edits:
        prev = edit.id
        for key in edit.joinedIds:
            if next_ids.get(prev) != key or key in consumed or key in changed:
                raise ValidationError("只能合并连续正文，不能跨过图片、表格或空白页")
            consumed.add(key)
            prev = key
    pages = [[]]
    cursor = 0
    flowing = False
    removed = False

    def new_page():
        nonlocal cursor
        if len(pages) > len(bodies)+500:
            raise ValidationError("新增页数过多，请分次编辑")
        pages.append([])
        cursor = upper

    for i, body in enumerate(bodies):
        if not body:
            if i:
                new_page()
            flowing = removed = False
            continue
        last = None
        for row in body:
            a,b,key = row["top"], row["bottom"], row["id"]
            if key in consumed:
                # The next paragraph keeps the gap after the original continuation.
                last = b
                continue
            edit = changed.get(key)
            if not flowing:
                if i and last is None:
                    new_page()
                cursor = a
            elif last is None:
                # Keep an existing break if growth was absorbed by whitespace.
                if len(pages) == i and not removed and cursor >= bodies[i-1][-1]["bottom"]-.1:
                    new_page()
                    cursor = a
                elif not removed:
                    cursor += 10
            elif not removed:
                cursor += max(0, a-last)
            last = b
            removed = False
            if edit:
                flowing = True
                if not edit.newText.strip():
                    # A zero-height caret target lets an active, emptied paragraph be retyped.
                    pages[-1].append(dict(**row, y=cursor, size=0, start=0, end=0))
                    removed = True
                    continue
                lines = edit.newText.split("\n")
                step = edit.fontSize * edit.lineHeight
                first = max(step, ((edit.baseline or 1)+.3)*edit.fontSize)
                original = fields[key]
                if original["fontSize"] == edit.fontSize and original["lineHeight"] == edit.lineHeight:
                    first = max(.8*step, b-a-step*(len(original.get("originalRects", [1]))-1))
                if first > lower-upper:
                    raise ValidationError("字号或行距过大，无法排入正文区")
                index = 0
                while index < len(lines):
                    if cursor+first > lower+.01:
                        new_page()
                    count = min(len(lines)-index, 1+int((lower-cursor-first+.01)//step))
                    size = first+(count-1)*step
                    pages[-1].append(dict(**row, y=cursor, size=size, start=index, end=index+count))
                    cursor += size
                    index += count
                    if index < len(lines):
                        new_page()
            else:
                rects = fields.get(key, {}).get("originalRects")
                if flowing and rects and cursor+b-a > lower+.01:
                    # Cut only between baselines. Keep at least two lines together when possible.
                    cuts = [a]+[(left[3]+right[1])*h/2 for left,right in zip(rects,rects[1:])]+[b]
                    index = 0
                    while index < len(rects):
                        end = index
                        while end < len(rects) and cursor+cuts[end+1]-cuts[index] <= lower+.01:
                            end += 1
                        if end-index < 2 and end < len(rects) and cursor > upper+.01:
                            new_page()
                            continue
                        if end == index:
                            raise ValidationError("行高超过正文区，请使用固定版式编辑")
                        if end == len(rects)-1 and end-index >= 3:
                            end -= 1
                        pages[-1].append({**row, "top":cuts[index], "bottom":cuts[end],
                                         "y":cursor, "start":index, "end":end})
                        cursor += cuts[end]-cuts[index]
                        index = end
                        if index < len(rects):
                            new_page()
                    continue
                if flowing and cursor+b-a > lower+.01:
                    new_page()
                    if cursor+b-a > lower+.01:
                        # A full-page illustration may use its original narrower margins.
                        if a < max((r["bottom"] for r in templates[min(len(pages)-1,len(templates)-1)]
                                    if r["top"] < h/2), default=0) or b > lower+.01:
                            raise ValidationError("图文块过大，无法在页眉和页脚之间完整放置")
                        cursor = a
                pages[-1].append(dict(**row, y=cursor))
                cursor += b-a
    while len(pages)>1 and pages[-1] and all(s.get("size")==0 for s in pages[-1]):
        empty = pages.pop()
        for s in empty:
            s["y"] = min(lower-16, max((x["y"]+x.get("size", x["bottom"]-x["top"]) for x in pages[-1]), default=upper))
        pages[-1].extend(empty)
    for i, items in enumerate(pages):
        for row in templates[min(i,len(templates)-1)]:
            if i >= len(templates) and row["number"]:
                digits = row["digits"]
                if digits and len(digits["text"]) < 8 and int(digits["text"]) == len(templates):
                    items.append({**row, "pageLabel":str(i+1)})
                continue
            items.append(row)
        items.sort(key=lambda s:s["y"])
    return dict(width=w, height=h, fields=fields, nextIds=next_ids, pages=pages, sourceCount=len(bodies))


def _copy(src, dst, segment):
    w = dst.rect.width
    a,b,y = segment["top"], segment["bottom"], segment["y"]
    clip = fitz.Rect(0,a,w,b)
    # Remove material outside the strip from the content stream as well as visually.
    with fitz.open() as tmp:
        tmp.insert_pdf(src, from_page=segment["src"]-1, to_page=segment["src"]-1,
                       links=False, annots=False)
        tmp[0].clip_to_rect(clip)
        dst.show_pdf_page(fitz.Rect(0,y,w,y+b-a),tmp,0,clip=clip)


def render(path, output, layout, edits):
    changed = {e.id:e for e in edits}
    w,h = layout["width"],layout["height"]
    with fitz.open(path) as source, fitz.open() as pdf:
        for items in layout["pages"]:
            page = pdf.new_page(width=w, height=h)
            aliases = {}
            for s in items:
                if "pageLabel" in s:
                    t = s["digits"]
                    x = t["rect"][0]*w
                    y = t["rect"][1]*h + t["baseline"]*t["fontSize"]
                    page.insert_text((x,y),s["pageLabel"],fontsize=t["fontSize"],
                                     color=tuple(int(t["colorHex"][k:k+2],16)/255 for k in (1,3,5)))
                elif "size" in s:
                    if not s["size"]:
                        continue
                    edit = changed[s["id"]]
                    text = "\n".join(edit.newText.split("\n")[s["start"]:s["end"]])
                    rect = edit.rect or layout["fields"][s["id"]]["rect"]
                    fmt = edit.model_copy(update={"firstIndent":0}) if s["start"] else edit
                    write_text(page, [rect[0], s["y"]/h, rect[2], (s["y"]+s["size"])/h],
                               text, fmt, aliases)
                else:
                    _copy(source, page, s)
        pdf.set_metadata(source.metadata)
        toc = source.get_toc()
        if toc:
            anchors = {}
            for i, items in enumerate(layout["pages"]):
                for s in items:
                    if "number" not in s and s.get("size") != 0:
                        anchors.setdefault(s["src"],i+1)
            pdf.set_toc([[level,title,anchors.get(num,min(num,len(pdf)))] for level,title,num in toc])
        pdf.subset_fonts()
        pdf.save(output, garbage=4, deflate=True)

