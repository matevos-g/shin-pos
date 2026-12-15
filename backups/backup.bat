@echo off
setlocal EnableExtensions EnableDelayedExpansion

set "SILENT=0"
if /I "%~1"=="--silent" set "SILENT=1"

pushd "%~dp0.."
set "REPO_DIR=%CD%"
set "BACKUP_DIR=%REPO_DIR%\backups"
set "LOG_FILE=%BACKUP_DIR%\backup.log"

if not exist "%BACKUP_DIR%" mkdir "%BACKUP_DIR%"

for /f "usebackq delims=" %%T in (`powershell -NoProfile -Command "Get-Date -Format 'yyyy-MM-dd_HH-mm-ss'"`) do set "TIMESTAMP=%%T"
if not defined TIMESTAMP (
    call :log "ERROR: Failed to generate timestamp."
    goto :fail
)

call :log "=== Backup started (%TIMESTAMP%) ==="

if not exist ".env" (
    call :log "ERROR: .env file not found in %REPO_DIR%."
    goto :fail
)

set "DB_HOST=localhost"
set "DB_PORT=3306"
set "DB_USER="
set "DB_PASSWORD="
set "DB_NAME="

for /f "usebackq eol=# tokens=1* delims==" %%A in (".env") do (
    set "KEY=%%~A"
    set "VAL=%%~B"
    for /f "tokens=* delims= " %%K in ("!KEY!") do set "KEY=%%K"
    if defined VAL (
        if "!VAL:~0,1!"=="^"" if "!VAL:~-1!"=="^"" set "VAL=!VAL:~1,-1!"
    )
    if /I "!KEY!"=="DB_HOST" set "DB_HOST=!VAL!"
    if /I "!KEY!"=="DB_PORT" set "DB_PORT=!VAL!"
    if /I "!KEY!"=="DB_USER" set "DB_USER=!VAL!"
    if /I "!KEY!"=="DB_PASSWORD" set "DB_PASSWORD=!VAL!"
    if /I "!KEY!"=="DB_NAME" set "DB_NAME=!VAL!"
)

if not defined DB_NAME (
    call :log "ERROR: DB_NAME is not set in .env."
    goto :fail
)
if not defined DB_USER (
    call :log "ERROR: DB_USER is not set in .env."
    goto :fail
)

set "MYSQLDUMP="
for /f "delims=" %%M in ('where mysqldump 2^>nul') do (
    if not defined MYSQLDUMP set "MYSQLDUMP=%%M"
)

if not defined MYSQLDUMP (
    for /d %%D in ("C:\Program Files\MySQL\MySQL Server*") do (
        if exist "%%~D\bin\mysqldump.exe" set "MYSQLDUMP=%%~D\bin\mysqldump.exe"
    )
)
if not defined MYSQLDUMP (
    for /d %%D in ("C:\Program Files\MariaDB*") do (
        if exist "%%~D\bin\mysqldump.exe" set "MYSQLDUMP=%%~D\bin\mysqldump.exe"
    )
)
if not defined MYSQLDUMP (
    if exist "C:\xampp\mysql\bin\mysqldump.exe" set "MYSQLDUMP=C:\xampp\mysql\bin\mysqldump.exe"
)

if not defined MYSQLDUMP (
    call :log "ERROR: mysqldump.exe not found in PATH or standard MySQL/MariaDB/XAMPP folders."
    goto :fail
)

set "DATED_FILE=%BACKUP_DIR%\pos_backup_%TIMESTAMP%.sql"
set "GIT_BACKUP_FILE=%BACKUP_DIR%\pos_full_backup.sql"

call :log "Running mysqldump for database '%DB_NAME%'..."
set "MYSQL_PWD=%DB_PASSWORD%"
"%MYSQLDUMP%" --host="%DB_HOST%" --port="%DB_PORT%" --user="%DB_USER%" --single-transaction --routines --triggers --events --default-character-set=utf8mb4 "%DB_NAME%" > "%DATED_FILE%"
set "DUMP_ERR=%ERRORLEVEL%"
set "MYSQL_PWD="

if not "%DUMP_ERR%"=="0" (
    call :log "ERROR: mysqldump exited with code %DUMP_ERR%."
    if exist "%DATED_FILE%" del /f /q "%DATED_FILE%" >nul 2>&1
    goto :fail
)

set "FILE_SIZE=0"
if exist "%DATED_FILE%" (
    for %%F in ("%DATED_FILE%") do set "FILE_SIZE=%%~zF"
)
if "%FILE_SIZE%"=="0" (
    call :log "ERROR: Dump file %DATED_FILE% is empty."
    if exist "%DATED_FILE%" del /f /q "%DATED_FILE%" >nul 2>&1
    goto :fail
)

copy /Y "%DATED_FILE%" "%GIT_BACKUP_FILE%" >nul
if errorlevel 1 (
    call :log "ERROR: Failed to copy dump to %GIT_BACKUP_FILE%."
    goto :fail
)

call :log "Physical backup saved: %DATED_FILE% (%FILE_SIZE% bytes)"

git add "backups/pos_full_backup.sql"
if errorlevel 1 (
    call :log "ERROR: git add failed."
    goto :fail
)

git diff --cached --quiet -- "backups/pos_full_backup.sql"
if errorlevel 1 (
    git commit -m "Database backup %TIMESTAMP%"
    if errorlevel 1 (
        call :log "ERROR: git commit failed."
        goto :fail
    )
) else (
    call :log "No changes in backups/pos_full_backup.sql; skipping commit."
)

git pull --rebase --autostash origin main
if errorlevel 1 (
    call :log "ERROR: git pull --rebase origin main failed."
    goto :fail
)

git push origin main
if errorlevel 1 (
    call :log "ERROR: git push origin main failed."
    goto :fail
)

call :log "=== Backup completed and pushed to GitHub ==="
popd
if "%SILENT%"=="0" pause
exit /b 0

:fail
call :log "=== Backup FAILED ==="
popd
if "%SILENT%"=="0" pause
exit /b 1

:log
echo [%DATE% %TIME%] %~1
>> "%LOG_FILE%" echo [%DATE% %TIME%] %~1
exit /b 0

