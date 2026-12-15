Dim fso, dir, batPath, shell
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
batPath = dir & "\backup.bat"
Set shell = CreateObject("WScript.Shell")
shell.Run """" & batPath & """ --silent", 0, True

