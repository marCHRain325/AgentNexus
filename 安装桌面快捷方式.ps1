$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot
$iconPath = Join-Path $projectRoot 'data\agentnexus.ico'
$vbsPath = Join-Path $projectRoot '启动灵枢.vbs'

# Ensure icon exists
& "$projectRoot\.venv\Scripts\python.exe" "$projectRoot\launcher\generate_icon.py"

$wsh = New-Object -ComObject WScript.Shell

# 1. Create shortcut inside project folder
$localLnk = Join-Path $projectRoot '灵枢 AgentNexus.lnk'
$sc1 = $wsh.CreateShortcut($localLnk)
$sc1.TargetPath = 'wscript.exe'
$sc1.Arguments = "`"$vbsPath`""
$sc1.WorkingDirectory = $projectRoot
$sc1.IconLocation = "$iconPath,0"
$sc1.Description = '灵枢 · AgentNexus — 个人全域 AI 智能体中枢'
$sc1.Save()
Write-Host "已生成项目快捷方式: $localLnk" -ForegroundColor Green

# 2. Optional desktop shortcut when passed -Desktop
if ($args -contains '-Desktop') {
    $desktop = [Environment]::GetFolderPath('Desktop')
    $deskLnk = Join-Path $desktop '灵枢 AgentNexus.lnk'
    Copy-Item -Force $localLnk $deskLnk
    Write-Host "已安装桌面快捷方式: $deskLnk" -ForegroundColor Cyan
} else {
    Write-Host "如需发送到桌面，请运行: .\安装桌面快捷方式.ps1 -Desktop" -ForegroundColor Yellow
}
