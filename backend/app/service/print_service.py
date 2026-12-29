"""Windows 桌面打印。仅在桌面调用时加载 pywebview 自带的 .NET 运行时。"""

from pathlib import Path

import pymupdf as fitz


def validate_pages(pages: list[int], count: int) -> None:
    if (not pages or len(pages) > count or
            any(type(p) is not int or not 1 <= p <= count for p in pages) or
            len(set(pages)) != len(pages)):
        raise ValueError("打印页码无效，请检查页码范围")


def _printing():
    import clr
    clr.AddReference("System.Drawing")
    from System.Drawing import Printing
    return Printing


def printers():
    printing = _printing()
    return {"names": list(printing.PrinterSettings.InstalledPrinters),
            "default": printing.PrinterSettings().PrinterName}


def print_pdf(path: Path, pages: list[int], printer: str, copies: int,
              *, output: Path | None = None):
    """按驱动默认纸张打印。output 仅用于本地虚拟打印机测试，不暴露给网页。"""
    if type(copies) is not int or not 1 <= copies <= 99:
        raise ValueError("份数应为 1 至 99")
    printing = _printing()
    from System import Array, Byte
    from System.Drawing import Image, RectangleF
    from System.IO import MemoryStream

    with fitz.open(path) as pdf:
        validate_pages(pages, len(pdf))
        job = printing.PrintDocument()
        index = 0

        def orient(sender, event):
            rect = pdf[pages[index] - 1].rect
            event.PageSettings.Landscape = rect.width > rect.height

        def draw(sender, event):
            nonlocal index
            page = pdf[pages[index] - 1]
            rect = page.rect
            # Graphics 原点是可打印区域左上角，单位是百分之一英寸。
            # 部分驱动切换横向后 PrintableArea 仍是纵向尺寸，取本页实际裁剪区。
            area = event.Graphics.VisibleClipBounds
            ratio = min(area.Width / rect.width, area.Height / rect.height)
            w, h = rect.width * ratio, rect.height * ratio
            target = RectangleF(area.X + (area.Width - w) / 2, area.Y + (area.Height - h) / 2, w, h)
            # 每次只保留一页，按实际输出尺寸渲染，限制大幅面内存开销。
            scale = min(3 * ratio, (16_000_000 / (rect.width * rect.height)) ** 0.5)
            pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False, annots=True)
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
            event.HasMorePages = index < len(pages)

        try:
            job.PrinterSettings.PrinterName = printer
            settings = job.PrinterSettings
            if not printer or not settings.IsValid:
                raise ValueError("打印机不可用，请重新选择")
            if copies > settings.MaximumCopies:
                raise ValueError(f"该打印机最多支持 {settings.MaximumCopies} 份")
            settings.Copies = copies
            if output is not None:
                settings.PrintToFile = True
                settings.PrintFileName = str(output.resolve())
            job.DocumentName = path.name
            job.PrintController = printing.StandardPrintController()
            job.QueryPageSettings += orient
            job.PrintPage += draw
            job.Print()
            if index != len(pages):
                raise RuntimeError("打印已中断，请检查打印队列")
        finally:
            job.Dispose()
