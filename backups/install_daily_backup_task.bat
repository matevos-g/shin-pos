@echo off
setlocal EnableExtensions

set "NO_PAUSE=0"
if /I "%~1"=="--no-pause" set "NO_PAUSE=1"

set "TASK_NAME=ShinPOS_Daily_Backup"
set "VBS_PATH=%~dp0run_hidden.vbs"

echo Registering daily scheduled task "%TASK_NAME%" at 6:05 PM...

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument '\"%VBS_PATH%\"';" ^
  "$trigger = New-ScheduledTaskTrigger -Daily -At 6:05PM;" ^
  "$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries;" ^
  "Register-ScheduledTask -TaskName '%TASK_NAME%' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null"

if errorlevel 1 (
    echo ERROR: Failed to register scheduled task. Try running this script as Administrator.
    if "%NO_PAUSE%"=="0" pause
    exit /b 1
)

echo.
schtasks /query /tn "%TASK_NAME%" /fo LIST
echo.
echo Scheduled task "%TASK_NAME%" registered successfully.
if "%NO_PAUSE%"=="0" pause
exit /b 0

