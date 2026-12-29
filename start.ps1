$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
& "$PSScriptRoot\.venv\Scripts\python.exe" "$PSScriptRoot\launcher\run_server.py"
Write-Host "灵枢 · AgentNexus 已启动: http://127.0.0.1:18420" -ForegroundColor Cyan
