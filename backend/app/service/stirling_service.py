"""
本机 Stirling-PDF 探测与互补联动服务。
职责：
1. 自动探测本地是否存在 Stirling-PDF 安装包/已安装桌面程序以及运行中的本机服务。
2. 提供合并、加密等与 Stirling-PDF 互补的高频工具：若本机 Stirling-PDF 在线则优先通过其 API 执行，
   未启动时自动优雅降级为本机 PyMuPDF 离线无损执行，确保用户始终零阻碍可用。
"""

from __future__ import annotations

import logging
import os
from pathlib import Path

import pymupdf as fitz
import httpx

from app.core.config import SETTINGS, AppSettings
from app.core.security import ValidationError, sanitize_filename
from app.repository.document_repository import DocumentRepository, document_repository
from app.schema.common import OperationResult
from app.schema.stirling import (
    StirlingEncryptRequest,
    StirlingMergeRequest,
    StirlingStatusResponse,
)
from app.service.document_service import DocumentService, document_service

logger = logging.getLogger(__name__)


class StirlingService:
    """管理与本机 Stirling-PDF 的状态检测和 REST API 互补联动。"""

    def __init__(
        self,
        repo: DocumentRepository = document_repository,
        doc_service: DocumentService = document_service,
        settings: AppSettings = SETTINGS,
    ) -> None:
        self._repo = repo
        self._doc_service = doc_service
        self._settings = settings

    @staticmethod
    def _validate_local_stirling_url(raw_url: str | None) -> str:
        """
        安全校验目标 Stirling-PDF 服务地址，仅允许 http/https 协议，防止非法协议注入。
        """
        url = (raw_url or SETTINGS.default_stirling_url).strip().rstrip("/")
        if not (url.startswith("http://") or url.startswith("https://")):
            raise ValidationError("Stirling-PDF URL must start with http:// or https://")
        return url

    def inspect_status(self, custom_url: str | None = None) -> StirlingStatusResponse:
        """
        检查本地 MSI 安装包、桌面程序安装目录以及本机 Stirling-PDF HTTP 服务在线状态。
        """
        service_url = self._validate_local_stirling_url(custom_url)

        # 安全探测常见位置是否存在用户下载的官方 MSI 安装包（兼容源码模式与安装后的打包模式）
        msi_path: str | None = None
        search_dirs: list[Path] = []
        resolved = Path(__file__).resolve()
        if len(resolved.parents) > 4:
            search_dirs.append(resolved.parents[4])
        search_dirs.extend([Path.home() / "Downloads", Path.cwd()])
        for directory in search_dirs:
            if directory.is_dir():
                matches = list(directory.glob("Stirling-PDF*.msi"))
                if matches:
                    msi_path = str(matches[0])
                    break

        # 检查 Windows 常见安装路径
        program_files = os.getenv("ProgramFiles", r"C:\Program Files")
        app_candidates = [
            Path(program_files) / "Stirling PDF" / "Stirling-PDF.exe",
            Path(os.getenv("LOCALAPPDATA", "")) / "Programs" / "Stirling PDF" / "Stirling-PDF.exe",
        ]
        installed_exe = next((str(p) for p in app_candidates if p.is_file()), None)

        reachable = False
        version: str | None = None
        detail = "未检测到运行中的本地 Stirling-PDF 服务（工作台内置全部核心功能与降级合并/加密仍可离线正常使用）"

        try:
            with httpx.Client(
                timeout=httpx.Timeout(connect=0.6, read=1.5, write=1.5, pool=1.0),
                trust_env=False,
            ) as client:
                resp = client.get(f"{service_url}/api/v1/info/status")
                if resp.status_code == 200:
                    reachable = True
                    payload = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
                    version = str(payload.get("version") or "online")
                    detail = f"已成功连接本机 Stirling-PDF 服务（版本：{version}），互补操作将自动联动"
        except (httpx.HTTPError, ValueError) as exc:
            logger.debug("Local Stirling-PDF service not reachable at %s: %s", service_url, exc)

        return StirlingStatusResponse(
            msiInstallerFound=msi_path is not None,
            msiInstallerPath=msi_path,
            desktopAppInstalled=installed_exe is not None,
            desktopAppPath=installed_exe,
            serviceUrl=service_url,
            serviceReachable=reachable,
            serviceVersion=version,
            detail=detail,
        )

    def merge_pdfs(self, request: StirlingMergeRequest) -> OperationResult:
        """
        合并多份 PDF 文档：若本机 Stirling-PDF 服务在线则调用其 /api/v1/general/merge-pdfs，
        否则自动使用本地 PyMuPDF 无损合并。
        """
        service_url = self._validate_local_stirling_url(request.stirlingUrl)
        safe_out = sanitize_filename(request.outputName, default_ext=".pdf")
        if not safe_out.lower().endswith(".pdf"):
            safe_out += ".pdf"

        resolved_paths: list[tuple[str, Path]] = []
        for doc_id in request.docIds:
            doc, path = self._doc_service.get_pdf_path(doc_id)
            resolved_paths.append((doc.filename, path))

        _, out_path, out_name = self._repo.create_file_path(safe_out, is_output=True)
        used_engine = "local_pymupdf"

        # 尝试联动本机 Stirling-PDF API
        try:
            files_payload = [
                ("fileInput", (fname, fpath.read_bytes(), "application/pdf"))
                for fname, fpath in resolved_paths
            ]
            with httpx.Client(
                timeout=httpx.Timeout(connect=0.6, read=15.0, write=10.0, pool=1.0),
                trust_env=False,
            ) as client:
                resp = client.post(f"{service_url}/api/v1/general/merge-pdfs", files=files_payload)
                if resp.status_code == 200 and resp.content.startswith(b"%PDF-"):
                    out_path.write_bytes(resp.content)
                    used_engine = "stirling_pdf_api"
        except httpx.HTTPError:
            used_engine = "local_pymupdf"

        if used_engine == "local_pymupdf":
            with fitz.open() as merged:
                for _, fpath in resolved_paths:
                    with fitz.open(fpath) as part:
                        merged.insert_pdf(part)
                merged.save(out_path, garbage=3, deflate=True)

        doc_info = self._doc_service.register_output_file(
            file_path=out_path,
            filename=out_name,
            media_type="application/pdf",
            operation="merge_pdfs",
            summary=f"已合并 {len(resolved_paths)} 个 PDF（引擎：{used_engine}）",
            source_doc_id=request.docIds[0],
        )
        return OperationResult(
            message=f"已完成 {len(resolved_paths)} 份 PDF 合并（使用引擎：{used_engine}）",
            document=doc_info,
            extra={"engine": used_engine, "mergedCount": len(resolved_paths)},
        )

    def encrypt_pdf(self, request: StirlingEncryptRequest) -> OperationResult:
        """
        对 PDF 施加 AES-256 密码保护（优先调用本机 Stirling-PDF，离线自动回退 PyMuPDF AES-256）。
        """
        service_url = self._validate_local_stirling_url(request.stirlingUrl)
        source_doc, source_path = self._doc_service.get_pdf_path(request.docId)
        stem = Path(source_doc.filename).stem
        _, out_path, out_name = self._repo.create_file_path(f"{stem}_已加密.pdf", is_output=True)

        owner_pwd = request.ownerPassword or request.userPassword
        used_engine = "local_pymupdf"

        try:
            with httpx.Client(
                timeout=httpx.Timeout(connect=0.6, read=15.0, write=10.0, pool=1.0),
                trust_env=False,
            ) as client:
                resp = client.post(
                    f"{service_url}/api/v1/security/add-password",
                    files={"fileInput": (source_doc.filename, source_path.read_bytes(), "application/pdf")},
                    data={
                        "password": request.userPassword,
                        "ownerPassword": owner_pwd,
                        "keyLength": "256",
                    },
                )
                if resp.status_code == 200 and resp.content.startswith(b"%PDF-"):
                    out_path.write_bytes(resp.content)
                    used_engine = "stirling_pdf_api"
        except httpx.HTTPError:
            used_engine = "local_pymupdf"

        if used_engine == "local_pymupdf":
            with fitz.open(source_path) as pdf:
                pdf.save(
                    out_path,
                    encryption=fitz.PDF_ENCRYPT_AES_256,
                    user_pw=request.userPassword,
                    owner_pw=owner_pwd,
                    permissions=fitz.PDF_PERM_PRINT | fitz.PDF_PERM_ACCESSIBILITY,
                )

        # 加密后文档无法在无密码时解析页数，直接登记为输出文件（保留原页数信息）
        size_bytes = out_path.stat().st_size
        from app.model.document import StoredDocument
        from app.service.document_service import to_document_info

        entity = StoredDocument(
            id=out_path.stem,
            filename=out_name,
            stored_path=str(out_path),
            media_type="application/pdf",
            size_bytes=size_bytes,
            page_count=source_doc.page_count,
            is_pdf=True,
            is_output=True,
            source_doc_id=source_doc.id,
            operation="encrypt_pdf",
            summary=f"已施加 AES-256 密码保护（引擎：{used_engine}）",
            metadata={"encrypted": True},
        )
        self._repo.save_document(entity)
        return OperationResult(
            message=f"已完成 AES-256 密码保护（使用引擎：{used_engine}）",
            document=to_document_info(entity),
            extra={"engine": used_engine},
        )


stirling_service = StirlingService()
