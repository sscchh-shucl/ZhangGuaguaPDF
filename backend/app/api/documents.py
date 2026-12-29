"""
文档管理、上传、预览与下载路由。
"""

from __future__ import annotations

from urllib.parse import quote

import pymupdf as fitz
from fastapi import HTTPException, APIRouter, File, Query, UploadFile
from fastapi.responses import FileResponse, Response

from app.schema.common import DocumentInfo
from app.service.print_service import validate_pages
from app.service.document_service import document_service

router = APIRouter(prefix="/api/documents", tags=["documents"])


@router.post("/upload", response_model=DocumentInfo)
async def upload_document(file: UploadFile = File(...)) -> DocumentInfo:
    """上传 PDF 原件并提取文档特征元数据。"""
    content = await file.read()
    return document_service.upload_pdf(file.filename or "document.pdf", content)


@router.get("", response_model=list[DocumentInfo])
def list_documents() -> list[DocumentInfo]:
    """列出本地工作区内全部上传与处理产物。"""
    return document_service.list_all()


@router.get("/{doc_id}", response_model=DocumentInfo)
def get_document(doc_id: str) -> DocumentInfo:
    """查询单个文档元数据详情。"""
    return document_service.get_info(doc_id)


@router.get("/{doc_id}/preview/{page_number}")
def preview_page(
    doc_id: str,
    page_number: int,
    scale: float = Query(default=1.4, ge=0.4, le=3.0),
) -> Response:
    """将指定页码实时渲染为高清 PNG 预览图。"""
    png_bytes = document_service.render_page_png(doc_id, page_number, scale=scale)
    return Response(content=png_bytes, media_type="image/png")


@router.post("/{doc_id}/print")
def printable_pdf(doc_id: str, pages: list[int]) -> Response:
    """浏览器模式直接交给 PDF 查看器打印，避免网页页眉和阅读区分页。"""
    doc, path = document_service.get_pdf_path(doc_id)
    try:
        validate_pages(pages, doc.page_count)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    if pages == list(range(1, doc.page_count + 1)):
        return FileResponse(path, media_type="application/pdf")
    with fitz.open(path) as pdf:
        pdf.select([p - 1 for p in pages])
        return Response(pdf.tobytes(garbage=1), media_type="application/pdf")


@router.get("/{doc_id}/download")
def download_document(doc_id: str) -> FileResponse:
    """下载指定工作区文档（带 RFC 5987 中文文件名编码头，防止浏览器下载中文名乱码）。"""
    file_path, filename, media_type = document_service.get_download_target(doc_id)
    encoded_name = quote(filename)
    headers = {"Content-Disposition": f"attachment; filename*=UTF-8''{encoded_name}"}
    return FileResponse(path=str(file_path), media_type=media_type, headers=headers)


@router.delete("/{doc_id}")
def delete_document(doc_id: str) -> dict[str, bool]:
    """删除单个工作区文档。"""
    document_service.delete(doc_id)
    return {"deleted": True}


@router.delete("")
def clear_documents() -> dict[str, int]:
    """清空全部工作区临时与历史文档。"""
    count = document_service.clear_all()
    return {"cleared": count}
