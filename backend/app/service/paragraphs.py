"""按页面几何关系重建可编辑的横排段落，不依赖 PDF 的内容流顺序。"""
from __future__ import annotations

import re
from dataclasses import dataclass
from statistics import median

import pymupdf as fitz

from app.service.page_edit import normalized


_LIST = re.compile(r"^(?:[●○•▪◆▶※]|[-–—]\s|[（(]?[0-9一二三四五六七八九十]+[、）)]|\d+\.\s|第[一二三四五六七八九十0-9]+[章节条])")
_CJK = re.compile(r"[\u2e80-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]")
_END = re.compile(r"""[。！？：…!?;:；.][]』」”’）)"']*$""")


@dataclass
class Line:
    data: dict
    box: fitz.Rect
    y: float
    size: float


def joiner(left: str, right: str) -> str:
    """中文排版不添加空格；英文跨行保留词界，保留原有的连字符。"""
    if not left or not right or _CJK.match(left[-1]) or _CJK.match(right[0]):
        return ""
    if left[-1] in "-‐‑/([‘“" or right[0] in ",.;:!?)]”’":
        return ""
    return " "


def _rules(page):
    # 单元格边框或横向分隔线不应成为可编辑段落的一部分。
    rules = []
    for path in page.get_drawings():
        for item in path["items"]:
            if item[0] == "l":
                a, b = item[1:3]
                if abs(a.y-b.y) < .6 and abs(a.x-b.x) > 8:
                    rules.append((a.y, min(a.x,b.x), max(a.x,b.x)))
            elif item[0] == "re":
                r = item[1]
                if r.width > 8:
                    rules.extend(((r.y0,r.x0,r.x1), (r.y1,r.x0,r.x1)))
    return rules


def _continues(group, nxt, rules):
    prev = group[-1]
    size = prev.size
    dy = nxt.y - prev.y
    if not .88*size <= dy <= 1.95*size or abs(size-nxt.size) > max(.3, .05*size):
        return False
    if any(prev.data[k] != nxt.data[k] for k in ("fontKey","bold","italic","colorHex")):
        return False
    if _LIST.match(nxt.data["text"]) or prev.box.width < 4*size:
        return False
    if prev.data["text"].endswith(("：", ":")):
        return False
    # 首行可有中文缩进；后续行的左边界应一致。两栏即使交替出现也分别追踪。
    delta = prev.box.x0 - nxt.box.x0
    if abs(delta) > .5*size and not (len(group) == 1 and .5*size < delta <= 3.05*size):
        return False
    if len(group) > 1:
        step = (prev.y-group[0].y)/(len(group)-1)
        if abs(step-dy) > max(1.5, step*.18):
            return False
    max_right = max(nxt.box.x1, *(line.box.x1 for line in group))
    room = max_right-prev.box.x1
    if room > max(3*size, .28*prev.box.width):
        return False
    if _END.search(prev.data["text"]) and (room > size*1.15 or dy > 1.72*size):
        return False
    if prev.box.width < 7*size and not _CJK.search(prev.data["text"]) and " " not in prev.data["text"]:
        return False
    return not any(prev.y+.08*size < y < nxt.y-.08*size
                   and min(prev.box.x1, x1)-max(prev.box.x0, x0) > size
                   for y, x0, x1 in rules)


def _paragraph(page, group):
    first = group[0]
    box = fitz.Rect(first.box)
    text, starts = "", []
    for line in group:
        box |= line.box
        part = line.data["text"]
        text += joiner(text, part)
        starts.append(len(text.encode("utf-16-le"))//2)  # 浏览器选区使用 UTF-16 偏移
        text += part
    step = median(b.y-a.y for a,b in zip(group,group[1:]))
    return {
        **first.data, "id": first.data["id"] + "_para", "text": text,
        "rect": normalized(page, box), "lineHeight": round(step/first.size, 4),
        "firstIndent": round(max(0, first.box.x0 - box.x0), 3),
        "originalRects": [line.data["rect"] for line in group],
        "sourceIds": [line.data["id"] for line in group], "sourceStarts": starts,
    }


def paragraphs(page: fitz.Page, blocks: list[dict]) -> list[dict]:
    lines = []
    for data in blocks:
        size = data["fontSize"]
        box = fitz.Rect(*(v*s for v,s in zip(data["rect"], [page.rect.width,page.rect.height]*2)))
        if 1 <= size <= 288 and not box.is_empty:
            lines.append(Line(data, box, box.y0+data["baseline"]*size, size))
    if len(lines) < 2:
        return []
    rules = _rules(page)
    groups = []
    active = []
    for line in sorted(lines, key=lambda row: (round(row.y, 2), row.box.x0)):
        active = [g for g in active if line.y-g[-1].y <= 2*g[-1].size]
        # 只与同列最近的上一行比较，不能越过中间的标题、列表或单元格。
        previous = [g for g in active if g[-1].y < line.y-.4*line.size
                    and g[-1].box.x0 < line.box.x1 and g[-1].box.x1 > line.box.x0]
        group = max(previous, key=lambda g:g[-1].y, default=None)
        if group and _continues(group, line, rules):
            group.append(line)
        else:
            active.append([line])
            groups.append(active[-1])
    return [_paragraph(page, group) for group in groups if len(group)>1]

