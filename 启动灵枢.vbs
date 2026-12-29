Set WshShell = CreateObject("WScript.Shell")
strDir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
strPy = strDir & "\.venv\Scripts\pythonw.exe"
strLauncher = strDir & "\launcher\run_server.py"
WshShell.Run """" & strPy & """ """ & strLauncher & """", 0, False
