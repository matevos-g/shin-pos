@echo off
setlocal EnableExtensions EnableDelayedExpansion

pushd "%~dp0"
set "REPO_DIR=%CD%"

echo ==========================================
echo   Shin POS - Full Windows Setup
echo ==========================================
echo.

where git >nul 2>&1
if errorlevel 1 (
    echo Git not found. Installing Git via winget...
    where winget >nul 2>&1
    if errorlevel 1 (
        echo ERROR: winget not found. Please install Git from https://git-scm.com/download/win
        goto :fail
    )
    winget install --id Git.Git -e --accept-package-agreements --accept-source-agreements
    call :refresh_path
)

where node >nul 2>&1
if errorlevel 1 (
    echo Node.js not found. Installing Node.js LTS via winget...
    where winget >nul 2>&1
    if errorlevel 1 (
        echo ERROR: winget not found. Please install Node.js LTS from https://nodejs.org/
        goto :fail
    )
    winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
    call :refresh_path
)

where git >nul 2>&1
if errorlevel 1 (
    echo ERROR: git is still not available in PATH. Restart terminal and re-run setup.bat.
    goto :fail
)

where node >nul 2>&1
if errorlevel 1 (
    echo ERROR: node is still not available in PATH. Restart terminal and re-run setup.bat.
    goto :fail
)

if not exist ".env" (
    echo ERROR: .env file not found in %REPO_DIR%.
    echo Please copy .env.example to .env, fill in DB_PASSWORD, and re-run setup.bat.
    goto :fail
)

echo [1/5] Installing npm dependencies...
call npm install
if errorlevel 1 (
    echo ERROR: npm install failed.
    goto :fail
)

echo.
echo [2/5] Setting up MySQL database...
call "%REPO_DIR%\dbsetup.bat" --no-pause
if errorlevel 1 (
    echo ERROR: dbsetup.bat failed.
    goto :fail
)

echo.
echo [3/5] Setting up GitHub Deploy Key...
call "%REPO_DIR%\backups\setup_github_key.bat" --no-pause
if errorlevel 1 (
    echo ERROR: setup_github_key.bat failed.
    goto :fail
)

echo.
echo [4/5] Installing daily 6:05 PM backup task...
call "%REPO_DIR%\backups\install_daily_backup_task.bat" --no-pause
if errorlevel 1 (
    echo ERROR: install_daily_backup_task.bat failed.
    goto :fail
)

echo.
echo [5/5] Starting POS server with PM2...
call npx pm2 describe shin-pos >nul 2>&1
if errorlevel 1 (
    call npx pm2 start server.js --name shin-pos
) else (
    call npx pm2 restart shin-pos
)
if errorlevel 1 (
    echo ERROR: Failed to start shin-pos with PM2.
    goto :fail
)
call npx pm2 save

echo.
echo ==========================================
echo   Setup Complete!
echo ==========================================
echo 1. Add the copied Deploy Key at:
echo    https://github.com/matevos-g/shin-pos/settings/keys
echo    (Make sure to check "Allow write access")
echo 2. For CI/CD, register a Windows self-hosted runner at:
echo    https://github.com/matevos-g/shin-pos/settings/actions/runners/new
echo    (Set repo variable POS_APP_DIR if the app is not in C:\POS)
echo.
popd
pause
exit /b 0

:refresh_path
for /f "usebackq delims=" %%P in (`powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"`) do set "PATH=%%P"
exit /b 0

:fail
echo.
echo === Setup FAILED ===
popd
pause
exit /b 1

