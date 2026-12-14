# 启动 张瓜瓜PDF 本地离线服务并自动打开浏览器
$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $RootDir "backend"
$PythonExe = Join-Path $BackendDir ".venv\Scripts\python.exe"
$Url = "http://127.0.0.1:8765"

if (-not (Test-Path $PythonExe)) {
    Write-Error "未找到虚拟环境 Python：$PythonExe，请先在 backend 目录运行 uv sync --python 3.12"
    exit 1
}

Write-Host "========================================================" -ForegroundColor Cyan
Write-Host "  张瓜瓜PDF 正在启动（纯本地离线 · 零数据上传）" -ForegroundColor Cyan
Write-Host "  浏览器访问地址：$Url" -ForegroundColor Green
Write-Host "  按 Ctrl+C 可随时安全停止服务" -ForegroundColor Gray
Write-Host "========================================================" -ForegroundColor Cyan

Start-Job -ScriptBlock {
    param($TargetUrl)
    Start-Sleep -Seconds 2
    Start-Process $TargetUrl
} -ArgumentList $Url | Out-Null

Set-Location $BackendDir
& $PythonExe -m uvicorn app.main:app --host 127.0.0.1 --port 8765
