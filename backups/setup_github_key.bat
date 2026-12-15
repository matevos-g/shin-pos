@echo off
setlocal EnableExtensions EnableDelayedExpansion

set "NO_PAUSE=0"
if /I "%~1"=="--no-pause" set "NO_PAUSE=1"

pushd "%~dp0.."

set "SSH_DIR=%USERPROFILE%\.ssh"
set "KEY_PATH=%SSH_DIR%\shin_pos_deploy_key"
set "PUB_PATH=%KEY_PATH%.pub"
set "SSH_CONFIG=%SSH_DIR%\config"
set "HOST_ALIAS=github-shin-pos"
set "REMOTE_URL=git@%HOST_ALIAS%:matevos-g/shin-pos.git"

if not exist "%SSH_DIR%" mkdir "%SSH_DIR%"

if not exist "%KEY_PATH%" (
    echo Generating Ed25519 SSH deploy key at "%KEY_PATH%"...
    where ssh-keygen >nul 2>&1
    if errorlevel 1 (
        echo ERROR: ssh-keygen not found. Please enable OpenSSH Client in Windows or install Git for Windows.
        goto :fail
    )
    ssh-keygen -t ed25519 -C "shin-pos-backup" -f "%KEY_PATH%" -N ""
    if errorlevel 1 (
        echo ERROR: ssh-keygen failed.
        goto :fail
    )
) else (
    echo Deploy key already exists at "%KEY_PATH%".
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$cfgPath = $env:SSH_CONFIG;" ^
  "$alias = $env:HOST_ALIAS;" ^
  "$content = if (Test-Path $cfgPath) { Get-Content -Raw $cfgPath } else { '' };" ^
  "if ($content -notmatch ('(?m)^Host\s+' + [regex]::Escape($alias) + '\s*$')) {" ^
  "  $block = \"`r`nHost $alias`r`n  HostName github.com`r`n  User git`r`n  IdentityFile ~/.ssh/shin_pos_deploy_key`r`n  IdentitiesOnly yes`r`n  StrictHostKeyChecking accept-new`r`n\";" ^
  "  Add-Content -Path $cfgPath -Value $block -Encoding ASCII;" ^
  "}"

if errorlevel 1 (
    echo ERROR: Failed to update SSH config at "%SSH_CONFIG%".
    goto :fail
)

git remote get-url origin >nul 2>&1
if errorlevel 1 (
    git remote add origin "%REMOTE_URL%"
) else (
    git remote set-url origin "%REMOTE_URL%"
)

if errorlevel 1 (
    echo ERROR: Failed to configure git origin remote.
    goto :fail
)

echo.
echo === Public Deploy Key ===
type "%PUB_PATH%"
type "%PUB_PATH%" | clip
echo.
echo (Copied public key to clipboard!)
echo Add this key at: https://github.com/matevos-g/shin-pos/settings/keys
echo IMPORTANT: Check "Allow write access" when adding the Deploy Key.
echo.

if "%NO_PAUSE%"=="0" (
    pause
    echo Testing SSH connection to GitHub...
    ssh -T git@%HOST_ALIAS%
    pause
)

popd
exit /b 0

:fail
popd
if "%NO_PAUSE%"=="0" pause
exit /b 1

