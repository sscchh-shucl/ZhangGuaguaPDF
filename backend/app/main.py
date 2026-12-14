"""
PDF Studio Pro 后端应用主入口。
同时支持开发模式前后端分离联调与单进程生产模式直接托管编译后的前端静态产物。
"""

from __future__ import annotations

import logging
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api.router import api_router
from app.core.config import SETTINGS, configure_logging, get_runtime_bundle_root, is_frozen_app
from app.core.security import ResourceNotFoundError, ValidationError


def _resolve_frontend_dist() -> Path:
    """兼容源码模式与 PyInstaller 打包态定位前端编译产物目录。"""
    if is_frozen_app():
        return get_runtime_bundle_root() / "frontend_dist"
    return Path(__file__).resolve().parents[2] / "frontend" / "dist"

configure_logging(SETTINGS.log_level)
logger = logging.getLogger(__name__)


def create_app() -> FastAPI:
    """创建并装配 FastAPI 应用实例。"""
    app = FastAPI(
        title=SETTINGS.app_name,
        version=SETTINGS.version,
        description="100% 本地离线运行的 PDF 增强工作台，深度补齐 Stirling-PDF 的中文与高阶办公短板",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(SETTINGS.cors_origins),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(ValidationError)
    async def handle_validation_error(_request: Request, exc: ValidationError) -> JSONResponse:
        return JSONResponse(status_code=400, content={"detail": str(exc)})

    @app.exception_handler(ResourceNotFoundError)
    async def handle_not_found_error(_request: Request, exc: ResourceNotFoundError) -> JSONResponse:
        return JSONResponse(status_code=404, content={"detail": str(exc)})

    @app.exception_handler(Exception)
    async def handle_unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled server error: %s", exc)
        return JSONResponse(status_code=500, content={"detail": "服务器处理文档时发生内部异常，请查看后端日志"})

    app.include_router(api_router)

    # 若前端已执行 build 或打包进 bundle，则由 FastAPI 单端口直接托管，极大简化双击启动体验
    frontend_dist = _resolve_frontend_dist()
    if frontend_dist.is_dir():
        assets_dir = frontend_dist / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        async def serve_spa(full_path: str) -> FileResponse:
            if full_path.startswith("api/"):
                return JSONResponse(status_code=404, content={"detail": "API route not found"})  # type: ignore[return-value]
            candidate = (frontend_dist / full_path).resolve()
            if full_path and candidate.is_file() and frontend_dist.resolve() in candidate.parents:
                return FileResponse(str(candidate))
            return FileResponse(str(frontend_dist / "index.html"))

    return app


app = create_app()
