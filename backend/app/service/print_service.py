"""Windows 桌面打印。仅在桌面调用时加载 pywebview 自带的 .NET 运行时。"""

from pathlib import Path
import re

import pymupdf as fitz

from app.service.print_layout import Paper, PrintOptions, compose, layout


def _printing():
    import clr
    clr.AddReference("System.Drawing")
    from System.Drawing import Printing
    return Printing


def printers():
    printing = _printing()
    return {"names": list(printing.PrinterSettings.InstalledPrinters),
            "default": printing.PrinterSettings().PrinterName}


def _paper_key(paper):
    return f"{paper.RawKind}:{paper.Width}x{paper.Height}:{paper.PaperName}"


def _decode_paper_name(name: str) -> str:
    """个别 Windows 驱动将 GBK 纸型名作为西文字符串返回，设备标识仍用原值。"""
    if re.search(r"[\u4e00-\u9fff]", name):
        return name
    for encoding in ("latin1", "cp1252"):
        try:
            raw = name.encode(encoding)
        except UnicodeError:
            continue
        for codec in ("utf8", "gbk"):
            try:
                decoded = raw.decode(codec)
            except UnicodeError:
                continue
            if re.search(r"[\u4e00-\u9fff]", decoded):
                return decoded
    return name


def _paper_name(paper) -> str:
    name = _decode_paper_name(paper.PaperName).strip()
    # 纸型下拉框另列实际尺寸，去掉驱动重复附加的毫米数。
    width, height = round(paper.Width * .254), round(paper.Height * .254)
    short = re.sub(rf"\s+{width}\s*[xX×]\s*{height}\s*(?:mm|毫米)?$", "", name)
    return re.sub(r"(\d)\s+开", r"\1开", short) or "自定义纸张"


def _is_a4(paper):
    # 驱动名称随语言变化，优先使用 Windows 标准纸型，其次按实际尺寸识别。
    return paper.RawKind == 9 or (
        abs(paper.Width * .254 - 210) < .75 and abs(paper.Height * .254 - 297) < .75)


def _configure(job, printer, key=""):
    job.PrinterSettings.PrinterName = printer
    settings = job.PrinterSettings
    if not printer or not settings.IsValid:
        raise ValueError("打印机不可用，请刷新列表")
    defaults = job.DefaultPageSettings
    defaults.Landscape = False
    choices = {_paper_key(p): p for p in [defaults.PaperSize, *settings.PaperSizes]
               if 50 <= p.Width <= 5000 and 50 <= p.Height <= 5000}
    if key and key not in choices:
        raise ValueError("该打印机不支持所选纸张，请刷新列表")
    if not choices:
        raise ValueError("未读取到有效的纸张尺寸，请检查驱动")
    a4 = next((p for p in choices.values() if p.RawKind == 9), None)
    if a4 is None:
        a4 = next((p for p in choices.values() if _is_a4(p)), None)
    selected = choices[key] if key else a4 or next(iter(choices.values()))
    defaults.PaperSize = selected
    # 纸张和驱动边距统一转换为 PDF 点；为横向翻转和装订保留对称安全边距。
    area = defaults.PrintableArea
    w, h = selected.Width, selected.Height
    mx = max(0, area.Left, w - area.Right)
    my = max(0, area.Top, h - area.Bottom)
    paper = Paper(key=_paper_key(selected), width=w*.72, height=h*.72, mx=mx*.72, my=my*.72)
    return {"paper": paper.model_dump(), "duplex": bool(settings.CanDuplex),
            "hasA4": a4 is not None,
            "papers": [{"key": k, "name": _paper_name(p), "width": round(p.Width * .254),
                        "height": round(p.Height * .254)} for k, p in choices.items()]}


def capabilities(printer, key):
    job = _printing().PrintDocument()
    try:
        return _configure(job, printer, key)
    finally:
        job.Dispose()


def print_pdf(path: Path, pages: list[int], printer: str, copies: int,
              options: dict | None = None, *, output: Path | None = None):
    """查询当前驱动并在提交前复核设备能力。output 仅用于虚拟打印机测试。"""
    if type(copies) is not int or not 1 <= copies <= 99:
        raise ValueError("份数应为 1 至 99")
    printing = _printing()
    from System import Array, Byte
    from System.Drawing import Image, RectangleF
    from System.IO import MemoryStream

    with fitz.open(path) as pdf:
        opt = PrintOptions.model_validate(options or {})
        job = printing.PrintDocument()
        index = 0

        def orient(sender, event):
            side = sides[index]
            event.PageSettings.Landscape = side.width > side.height

        def draw(sender, event):
            nonlocal index
            side = sides[index]
            # 图形原点位于可打印区域，绘制纸面时扣除驱动的物理偏移。
            area = event.Graphics.VisibleClipBounds
            x = event.PageSettings.HardMarginX
            y = event.PageSettings.HardMarginY
            if abs(area.Width - side.width/.72) < 1:
                x = 0
            if abs(area.Height - side.height/.72) < 1:
                y = 0
            target = RectangleF(area.X - x, area.Y - y, side.width/.72, side.height/.72)
            scale = min(300 / 72, (16_000_000 / (side.width * side.height)) ** .5)
            with fitz.open() as out:
                page = compose(pdf, out, side, opt)
                pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
            stream = MemoryStream(Array[Byte](pix.tobytes("png")))
            try:
                image = Image.FromStream(stream)
                try:
                    event.Graphics.DrawImage(image, target)
                finally:
                    image.Dispose()
            finally:
                stream.Dispose()
            index += 1
            event.HasMorePages = index < len(sides)

        try:
            caps = _configure(job, printer, opt.paper.key if options else "")
            actual = Paper.model_validate(caps["paper"])
            if options and any(abs(getattr(actual, k) - getattr(opt.paper, k)) > .01
                               for k in ("width", "height", "mx", "my")):
                raise ValueError("打印机设置已更改，请刷新后重新预览")
            opt.paper = actual
            sides = layout(pdf, pages, opt)
            settings = job.PrinterSettings
            if opt.duplex in ("long", "short") and not caps["duplex"]:
                raise ValueError("所选驱动不支持双面，请改用分次打印")
            if caps["duplex"]:
                settings.Duplex = {"long": printing.Duplex.Vertical, "short": printing.Duplex.Horizontal}.get(
                    opt.duplex, printing.Duplex.Simplex)
            if copies > settings.MaximumCopies:
                raise ValueError(f"该打印机最多支持 {settings.MaximumCopies} 份")
            settings.Copies = copies
            if copies > 1:
                settings.Collate = True
            if output is not None:
                settings.PrintToFile = True
                settings.PrintFileName = str(output.resolve())
            job.DocumentName = path.name
            job.PrintController = printing.StandardPrintController()
            job.QueryPageSettings += orient
            job.PrintPage += draw
            job.Print()
            if index != len(sides):
                raise RuntimeError("打印已中断，请检查打印队列")
        finally:
            job.Dispose()
