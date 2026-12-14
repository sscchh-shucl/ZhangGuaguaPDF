"""
本机 Stirling-PDF 探测与互补 API 联动 Schema。
"""

from __future__ import annotations

from pydantic import BaseModel, Field


class StirlingStatusResponse(BaseModel):
    """本机 Stirling-PDF 安装包/安装路径与运行服务探测结果。"""

    msiInstallerFound: bool
    msiInstallerPath: str | None = None
    desktopAppInstalled: bool
    desktopAppPath: str | None = None
    serviceUrl: str
    serviceReachable: bool
    serviceVersion: str | None = None
    detail: str = ""


class StirlingEncryptRequest(BaseModel):
    """通过本机运行中的 Stirling-PDF API 对文档加密（或内置 QPDF/PyMuPDF 降级处理）。"""

    docId: str
    stirlingUrl: str | None = None
    ownerPassword: str = Field(default="", max_length=64)
    userPassword: str = Field(..., min_length=1, max_length=64)


class StirlingMergeRequest(BaseModel):
    """合并工作区内多个已上传的 PDF（优先联动本机 Stirling-PDF，不可达时自动本地无损回退）。"""

    docIds: list[str] = Field(..., min_length=2, max_length=30)
    stirlingUrl: str | None = None
    outputName: str = Field(default="merged.pdf", max_length=100)
