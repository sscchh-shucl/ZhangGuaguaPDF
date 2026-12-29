# 一键重新构建 张瓜瓜PDF 标准 Windows 64位安装包
# 生成图标、编译前端、打包桌面程序、生成安装向导
$ErrorActionPreference = "Stop"

$InstallerDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $InstallerDir
$FrontendDir = Join-Path $ProjectRoot "frontend"
$BackendDir = Join-Path $ProjectRoot "backend"
$PyInstallerExe = Join-Path $BackendDir ".venv\Scripts\pyinstaller.exe"
$IsccExe = Join-Path $InstallerDir "tools\inno\ISCC.exe"

Write-Host "[1/4] 正在生成应用程序图标..." -ForegroundColor Cyan
& (Join-Path $InstallerDir "build-icon.ps1")

Write-Host "[2/4] 正在编译 React TypeScript 前端..." -ForegroundColor Cyan
Set-Location $FrontendDir
npm run build
if ($LASTEXITCODE -ne 0) { throw "前端构建失败" }

$env:PYTHONPATH = $BackendDir
Write-Host "[3/4] 正在使用 PyInstaller 打包全离线独立可执行程序..." -ForegroundColor Cyan
& $PyInstallerExe --clean --noconfirm `
    --distpath (Join-Path $InstallerDir "dist") `
    --workpath (Join-Path $InstallerDir "build") `
    (Join-Path $InstallerDir "pdf_studio_pro.spec")
if ($LASTEXITCODE -ne 0) { throw "PyInstaller 打包失败" }

Write-Host "[4/4] 正在使用 Inno Setup 生成单文件中文安装包..." -ForegroundColor Cyan
if (-not (Test-Path $IsccExe)) { throw "未找到 Inno Setup 编译器：$IsccExe" }
& $IsccExe (Join-Path $InstallerDir "pdf_studio_pro.iss")
if ($LASTEXITCODE -ne 0) { throw "Inno Setup 编译失败" }

Write-Host "`n打包完成！安装包已输出至：$(Join-Path (Split-Path -Parent $ProjectRoot) '张瓜瓜PDF-安装包-2.3.3-x64.exe')" -ForegroundColor Green
