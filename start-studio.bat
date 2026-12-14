@echo off
chcp 65001 >nul
setlocal
title 张瓜瓜PDF - 本地离线 PDF 增强工作台

set "ROOT_DIR=%~dp0"
set "BACKEND_DIR=%ROOT_DIR%backend"
set "PYTHON_EXE=%BACKEND_DIR%\.venv\Scripts\python.exe"

if not exist "%PYTHON_EXE%" (
    echo [错误] 未找到后端虚拟环境：%PYTHON_EXE%
    echo 请先在 backend 目录执行：uv sync --python 3.12
    pause
    exit /b 1
)

echo ========================================================
echo   正在启动 张瓜瓜PDF（纯本地离线运行，零数据上传）
echo   访问地址：http://127.0.0.1:8765
echo   提示：关闭本窗口即可停止本地服务
echo ========================================================
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:8765"
cd /d "%BACKEND_DIR%"
"%PYTHON_EXE%" -m uvicorn app.main:app --host 127.0.0.1 --port 8765
pause
