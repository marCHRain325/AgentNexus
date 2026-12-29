<#
.SYNOPSIS
  灵枢 · AgentNexus 一键初始化脚本（克隆仓库后首次运行）
#>
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

Write-Host "==> 1/4 创建 Python 虚拟环境并安装后端依赖..." -ForegroundColor Cyan
if (-not (Test-Path "$PSScriptRoot\.venv\Scripts\python.exe")) {
    python -m venv .venv
}
& "$PSScriptRoot\.venv\Scripts\python.exe" -m pip install --upgrade pip -q
& "$PSScriptRoot\.venv\Scripts\pip.exe" install -r requirements.txt

Write-Host "==> 2/4 安装前端依赖并构建生产资源..." -ForegroundColor Cyan
Set-Location "$PSScriptRoot\frontend"
if (Get-Command pnpm -ErrorAction SilentlyContinue) {
    pnpm install
    pnpm run build
} else {
    npm install
    npm run build
}

Set-Location $PSScriptRoot
Write-Host "==> 3/4 生成应用图标与快捷方式..." -ForegroundColor Cyan
& "$PSScriptRoot\.venv\Scripts\python.exe" "$PSScriptRoot\launcher\generate_icon.py"
& "$PSScriptRoot\安装桌面快捷方式.ps1"

Write-Host "==> 4/4 运行核心与安全自检测试..." -ForegroundColor Cyan
$env:PYTHONPATH = $PSScriptRoot
& "$PSScriptRoot\.venv\Scripts\pytest.exe" -v

Write-Host ""
Write-Host "初始化完成！双击「灵枢 AgentNexus.lnk」或运行 .\start.ps1 即可启动。" -ForegroundColor Green
