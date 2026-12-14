"""
中文办公增强路由（电子公章生成、骑缝章、定点盖章、防乱码中文水印、智能目录书签）。
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, File, Form, UploadFile
from fastapi.responses import Response

from app.schema.common import OperationResult
from app.schema.office import (
    AutoBookmarkRequest,
    GenerateSealRequest,
    SaveBookmarksRequest,
    WatermarkRequest,
)
from app.service.office_service import office_service

router = APIRouter(prefix="/api/office", tags=["office"])


@router.post("/generate-seal")
def generate_seal(request: GenerateSealRequest) -> Response:
    """实时生成透明背景的标准中文圆形电子印章 PNG。"""
    png_bytes = office_service.generate_round_seal_png(request)
    return Response(content=png_bytes, media_type="image/png")


@router.post("/cross-page-seal", response_model=OperationResult)
async def apply_cross_page_seal(
    docId: str = Form(...),
    edge: str = Form(default="right"),
    sealDiameterMm: float = Form(default=42.0),
    verticalRatio: float = Form(default=0.5),
    opacity: float = Form(default=0.88),
    removeWhiteBg: bool = Form(default=True),
    skipFirstPage: bool = Form(default=False),
    pageRange: str | None = Form(default=None),
    companyName: str | None = Form(default=None),
    centerText: str = Form(default="合同专用章"),
    colorHex: str = Form(default="#D92121"),
    fontKey: str = Form(default="simsun"),
    sealFile: UploadFile | None = File(default=None),
) -> OperationResult:
    """
    对 PDF 加盖智能骑缝章。
    支持两种印章来源：上传用户自有印章图片，或传入 companyName 现场自动生成标准圆形章。
    """
    if sealFile is not None and sealFile.filename:
        seal_bytes = await sealFile.read()
        seal_name = sealFile.filename
    else:
        gen_req = GenerateSealRequest(
            companyName=(companyName or "个人文档核验专用章"),
            centerText=centerText,
            colorHex=colorHex,
            fontKey=fontKey,
        )
        seal_bytes = office_service.generate_round_seal_png(gen_req)
        seal_name = "generated_seal.png"
        removeWhiteBg = False

    return office_service.apply_cross_page_seal(
        doc_id=docId,
        seal_bytes=seal_bytes,
        seal_filename=seal_name,
        edge=edge,
        seal_diameter_mm=sealDiameterMm,
        vertical_ratio=verticalRatio,
        opacity=opacity,
        remove_white_bg=removeWhiteBg,
        skip_first_page=skipFirstPage,
        page_range=pageRange,
    )


@router.post("/page-stamp", response_model=OperationResult)
async def apply_page_stamp(
    docId: str = Form(...),
    xRatio: float = Form(default=0.78),
    yRatio: float = Form(default=0.80),
    sealDiameterMm: float = Form(default=42.0),
    opacity: float = Form(default=0.88),
    removeWhiteBg: bool = Form(default=True),
    pageRange: str | None = Form(default=None),
    companyName: str | None = Form(default=None),
    centerText: str = Form(default="专用章"),
    colorHex: str = Form(default="#D92121"),
    fontKey: str = Form(default="simsun"),
    sealFile: UploadFile | None = File(default=None),
) -> OperationResult:
    """在指定页面的坐标处加盖电子印章。"""
    if sealFile is not None and sealFile.filename:
        seal_bytes = await sealFile.read()
        seal_name = sealFile.filename
    else:
        gen_req = GenerateSealRequest(
            companyName=(companyName or "个人电子印章"),
            centerText=centerText,
            colorHex=colorHex,
            fontKey=fontKey,
        )
        seal_bytes = office_service.generate_round_seal_png(gen_req)
        seal_name = "generated_seal.png"
        removeWhiteBg = False

    return office_service.apply_page_stamp(
        doc_id=docId,
        seal_bytes=seal_bytes,
        seal_filename=seal_name,
        x_ratio=xRatio,
        y_ratio=yRatio,
        seal_diameter_mm=sealDiameterMm,
        opacity=opacity,
        remove_white_bg=removeWhiteBg,
        page_range=pageRange,
    )


@router.post("/watermark", response_model=OperationResult)
def apply_watermark(request: WatermarkRequest) -> OperationResult:
    """添加基于本机中文字体的防乱码矢量水印。"""
    return office_service.apply_chinese_watermark(request)


@router.get("/bookmarks/{doc_id}")
def get_bookmarks(doc_id: str) -> dict[str, list[dict[str, Any]]]:
    """获取 PDF 当前已有目录书签。"""
    return {"bookmarks": office_service.get_bookmarks(doc_id)}


@router.post("/bookmarks/auto-detect", response_model=OperationResult)
def auto_detect_bookmarks(request: AutoBookmarkRequest) -> OperationResult:
    """智能识别中文多级标题生成目录树。"""
    return office_service.detect_chinese_bookmarks(request)


@router.post("/bookmarks/save", response_model=OperationResult)
def save_bookmarks(request: SaveBookmarksRequest) -> OperationResult:
    """保存目录树到 PDF 文件。"""
    return office_service.save_bookmarks(request)
