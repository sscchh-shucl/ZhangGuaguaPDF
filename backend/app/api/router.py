"""
统一汇总注册全部业务 API 路由与健康检查接口。
"""

from __future__ import annotations

from fastapi import APIRouter

from app.api import (
    documents,
    editor,
    forms,
    ocr_convert,
    office,
    organize,
    pro_convert,
    reader,
    stirling,
    wysiwyg,
)
from app.core.config import SETTINGS
from app.core.fonts import list_available_fonts
from app.schema.common import FontOption, HealthResponse
from app.service.ocr_service import ocr_service

api_router = APIRouter()


@api_router.get("/api/health", response_model=HealthResponse, tags=["system"])
def health_check() -> HealthResponse:
    """返回服务健康状态、可用中文字体与本地 OCR 引擎就绪状态。"""
    fonts = [FontOption(**item) for item in list_available_fonts()]
    return HealthResponse(
        status="ok",
        appName=SETTINGS.app_name,
        version=SETTINGS.version,
        availableFonts=fonts,
        ocrEngineReady=ocr_service.is_ready(),
    )


api_router.include_router(documents.router)
api_router.include_router(reader.router)
api_router.include_router(organize.router)
api_router.include_router(wysiwyg.router)
api_router.include_router(pro_convert.router)
api_router.include_router(ocr_convert.router)
api_router.include_router(office.router)
api_router.include_router(forms.router)
api_router.include_router(editor.router)
api_router.include_router(stirling.router)
