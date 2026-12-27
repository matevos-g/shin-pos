@echo off
setlocal EnableExtensions EnableDelayedExpansion

set "NO_PAUSE=0"
if /I "%~1"=="--no-pause" set "NO_PAUSE=1"

pushd "%~dp0"
set "REPO_DIR=%CD%"

echo === Shin POS MySQL Database Setup ===
echo.

if not exist ".env" (
    echo ERROR: .env file not found in %REPO_DIR%.
    echo Please create .env with DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, and DB_NAME first.
    goto :fail
)

set "DB_HOST=localhost"
set "DB_PORT=3306"
set "DB_USER=root"
set "DB_PASSWORD="
set "DB_NAME=pos"

for /f "usebackq eol=# tokens=1* delims==" %%A in (".env") do (
    set "KEY=%%~A"
    set "VAL=%%~B"
    for /f "tokens=* delims= " %%K in ("!KEY!") do set "KEY=%%K"
    if defined VAL (
        if "!VAL:~0,1!"=="^"" if "!VAL:~-1!"=="^"" set "VAL=!VAL:~1,-1!"
    )
    if /I "!KEY!"=="DB_HOST" if not "!VAL!"=="" set "DB_HOST=!VAL!"
    if /I "!KEY!"=="DB_PORT" if not "!VAL!"=="" set "DB_PORT=!VAL!"
    if /I "!KEY!"=="DB_USER" if not "!VAL!"=="" set "DB_USER=!VAL!"
    if /I "!KEY!"=="DB_PASSWORD" set "DB_PASSWORD=!VAL!"
    if /I "!KEY!"=="DB_NAME" if not "!VAL!"=="" set "DB_NAME=!VAL!"
)

call :find_mysql
if not defined MYSQL_EXE (
    echo MySQL was not found. Attempting installation via winget...
    where winget >nul 2>&1
    if errorlevel 1 (
        echo ERROR: winget is not available and MySQL is not installed.
        echo Download and install MySQL Community Server from:
        echo https://dev.mysql.com/downloads/mysql/
        goto :fail
    )
    winget install --id Oracle.MySQL -e --accept-package-agreements --accept-source-agreements
    call :find_mysql
)

if not defined MYSQL_EXE (
    echo ERROR: mysql.exe could not be located.
    echo Download and install MySQL Community Server from:
    echo https://dev.mysql.com/downloads/mysql/
    goto :fail
)

echo Found MySQL client: "%MYSQL_EXE%"

set "SVC_NAME="
for %%S in (MySQL84 MySQL80 MySQL MariaDB) do (
    if not defined SVC_NAME (
        sc query "%%S" >nul 2>&1
        if not errorlevel 1 set "SVC_NAME=%%S"
    )
)

if defined SVC_NAME (
    echo Found Windows service: %SVC_NAME%
    sc query "%SVC_NAME%" | findstr /I "RUNNING" >nul
    if errorlevel 1 (
        echo Starting service %SVC_NAME%...
        net start "%SVC_NAME%"
        if errorlevel 1 (
            echo ERROR: Failed to start %SVC_NAME%. Try right-clicking dbsetup.bat and choosing "Run as administrator".
            goto :fail
        )
    )
) else (
    if not defined MYSQLD_EXE (
        echo ERROR: No MySQL Windows service found and mysqld.exe was not found.
        goto :fail
    )
    echo No MySQL Windows service found. Initializing and installing MySQL84...
    for %%P in ("%MYSQLD_EXE%") do set "MYSQL_BIN=%%~dpP"
    for %%P in ("!MYSQL_BIN!..") do set "MYSQL_BASE=%%~fP"
    if not exist "!MYSQL_BASE!\data" (
        "%MYSQLD_EXE%" --initialize-insecure --console
        if errorlevel 1 (
            echo ERROR: MySQL initialization failed. Try running dbsetup.bat as Administrator.
            goto :fail
        )
    )
    "%MYSQLD_EXE%" --install MySQL84
    if errorlevel 1 (
        echo ERROR: Failed to install MySQL84 service. Right-click dbsetup.bat and choose "Run as administrator".
        goto :fail
    )
    net start MySQL84
    if errorlevel 1 (
        echo ERROR: Failed to start MySQL84 service. Right-click dbsetup.bat and choose "Run as administrator".
        goto :fail
    )
)

set "AUTH_USER="
set "AUTH_PWD="

set "MYSQL_PWD=%DB_PASSWORD%"
"%MYSQL_EXE%" --host="%DB_HOST%" --port="%DB_PORT%" --user="%DB_USER%" -e "SELECT 1;" >nul 2>&1
if not errorlevel 1 (
    set "AUTH_USER=%DB_USER%"
    set "AUTH_PWD=%DB_PASSWORD%"
)

if not defined AUTH_USER (
    set "MYSQL_PWD="
    "%MYSQL_EXE%" --host="%DB_HOST%" --port="%DB_PORT%" --user="root" -e "SELECT 1;" >nul 2>&1
    if not errorlevel 1 (
        set "AUTH_USER=root"
        set "AUTH_PWD="
    )
)

if not defined AUTH_USER (
    echo Could not connect with .env credentials or empty root password.
    set /p "CURRENT_ROOT_PWD=Enter existing MySQL root password: "
    set "MYSQL_PWD=!CURRENT_ROOT_PWD!"
    "%MYSQL_EXE%" --host="%DB_HOST%" --port="%DB_PORT%" --user="root" -e "SELECT 1;" >nul 2>&1
    if errorlevel 1 (
        set "MYSQL_PWD="
        echo ERROR: Authentication failed with the provided root password.
        goto :fail
    )
    set "AUTH_USER=root"
    set "AUTH_PWD=!CURRENT_ROOT_PWD!"
    set "CURRENT_ROOT_PWD="
)
set "MYSQL_PWD="

set "SETUP_SQL=%TEMP%\shin_pos_dbsetup_%RANDOM%.sql"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$db = $env:DB_NAME.Replace('`','``');" ^
  "$usr = $env:DB_USER.Replace(\"'\",\"''\");" ^
  "$pwd = $env:DB_PASSWORD.Replace(\"'\",\"''\");" ^
  "$lines = @(\"CREATE DATABASE IF NOT EXISTS ``$db`` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;\");" ^
  "if ($env:DB_USER -ieq 'root') {" ^
  "  $lines += \"ALTER USER 'root'@'localhost' IDENTIFIED BY '$pwd';\";" ^
  "} else {" ^
  "  $lines += \"CREATE USER IF NOT EXISTS '$usr'@'localhost' IDENTIFIED BY '$pwd';\";" ^
  "  $lines += \"ALTER USER '$usr'@'localhost' IDENTIFIED BY '$pwd';\";" ^
  "  $lines += \"GRANT ALL PRIVILEGES ON ``$db``.* TO '$usr'@'localhost';\";" ^
  "}" ^
  "$lines += 'FLUSH PRIVILEGES;';" ^
  "[System.IO.File]::WriteAllLines($env:SETUP_SQL, $lines, (New-Object System.Text.UTF8Encoding($false)))"

if errorlevel 1 (
    echo ERROR: Failed to generate setup SQL script.
    if exist "%SETUP_SQL%" del /f /q "%SETUP_SQL%" >nul 2>&1
    goto :fail
)

echo Configuring database "%DB_NAME%" and user "%DB_USER%"...
set "MYSQL_PWD=%AUTH_PWD%"
"%MYSQL_EXE%" --host="%DB_HOST%" --port="%DB_PORT%" --user="%AUTH_USER%" --default-character-set=utf8mb4 < "%SETUP_SQL%"
set "SQL_ERR=%ERRORLEVEL%"
set "MYSQL_PWD="
set "AUTH_PWD="
if exist "%SETUP_SQL%" del /f /q "%SETUP_SQL%" >nul 2>&1

if not "%SQL_ERR%"=="0" (
    echo ERROR: Failed to configure database and user.
    goto :fail
)

set "HAS_PRODUCTS="
set "MYSQL_PWD=%DB_PASSWORD%"
for /f "delims=" %%T in ('"%MYSQL_EXE%" --host="%DB_HOST%" --port="%DB_PORT%" --user="%DB_USER%" -N -B -e "SHOW TABLES LIKE 'products';" "%DB_NAME%" 2^>nul') do (
    set "HAS_PRODUCTS=%%T"
)
set "MYSQL_PWD="

if defined HAS_PRODUCTS (
    echo Existing database detected ^("products" table already exists^).
    echo Skipping backup SQL import to preserve existing production data.
) else (
    set "BACKUP_SQL="
    if exist "backups\pos_full_backup.sql" (
        set "BACKUP_SQL=backups\pos_full_backup.sql"
    ) else if exist "pos_full_backup.sql" (
        set "BACKUP_SQL=pos_full_backup.sql"
    ) else (
        echo ERROR: Neither backups\pos_full_backup.sql nor pos_full_backup.sql was found.
        goto :fail
    )

    echo Importing "!BACKUP_SQL!" into "%DB_NAME%"...
    set "MYSQL_PWD=%DB_PASSWORD%"
    "%MYSQL_EXE%" --host="%DB_HOST%" --port="%DB_PORT%" --user="%DB_USER%" --default-character-set=utf8mb4 "%DB_NAME%" < "!BACKUP_SQL!"
    set "IMP_ERR=%ERRORLEVEL%"
    set "MYSQL_PWD="

    if not "!IMP_ERR!"=="0" (
        echo ERROR: Failed to import "!BACKUP_SQL!".
        goto :fail
    )
)

echo Verifying connection and tables...
set "MYSQL_PWD=%DB_PASSWORD%"
"%MYSQL_EXE%" --host="%DB_HOST%" --port="%DB_PORT%" --user="%DB_USER%" --default-character-set=utf8mb4 "%DB_NAME%" -e "SHOW TABLES;"
set "VER_ERR=%ERRORLEVEL%"
set "MYSQL_PWD="

if not "%VER_ERR%"=="0" (
    echo ERROR: Verification query failed.
    goto :fail
)

echo Running additive HDM migrations...
call node "%REPO_DIR%\utils\migrate.js"
if errorlevel 1 (
    echo ERROR: Failed to run additive HDM migrations.
    goto :fail
)

echo Assigning ADG (ATGAA) codes to existing products...
call node "%REPO_DIR%\utils\assignAdgCodes.js"
if errorlevel 1 (
    echo ERROR: Failed to assign ADG codes to products.
    goto :fail
)

echo.
echo === Database setup completed successfully! ===
popd
if "%NO_PAUSE%"=="0" pause
exit /b 0

:find_mysql
set "MYSQL_EXE="
set "MYSQLD_EXE="
for /f "delims=" %%M in ('where mysql 2^>nul') do (
    if not defined MYSQL_EXE set "MYSQL_EXE=%%M"
)
if not defined MYSQL_EXE (
    if exist "C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" set "MYSQL_EXE=C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe"
)
if not defined MYSQL_EXE (
    for /d %%D in ("C:\Program Files\MySQL\MySQL Server*") do (
        if exist "%%~D\bin\mysql.exe" set "MYSQL_EXE=%%~D\bin\mysql.exe"
    )
)
if not defined MYSQL_EXE (
    for /d %%D in ("C:\Program Files\MariaDB*") do (
        if exist "%%~D\bin\mysql.exe" set "MYSQL_EXE=%%~D\bin\mysql.exe"
    )
)
if not defined MYSQL_EXE (
    if exist "C:\xampp\mysql\bin\mysql.exe" set "MYSQL_EXE=C:\xampp\mysql\bin\mysql.exe"
)
if defined MYSQL_EXE (
    for %%P in ("%MYSQL_EXE%") do (
        if exist "%%~dpPmysqld.exe" set "MYSQLD_EXE=%%~dpPmysqld.exe"
    )
)
exit /b 0

:fail
echo.
echo === Database setup FAILED ===
popd
if "%NO_PAUSE%"=="0" pause
exit /b 1

