@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

set "APP_HOST=127.0.0.1"
set "APP_PORT=8010"

if exist ".env" (
  for /f "usebackq eol=# tokens=1,* delims==" %%A in (".env") do (
    if /i "%%A"=="APP_HOST" set "APP_HOST=%%B"
    if /i "%%A"=="APP_PORT" set "APP_PORT=%%B"
  )
)

where python >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Python 3.11+ was not found on PATH. Install Python from https://www.python.org/downloads/ and check "Add python.exe to PATH".
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo [1/4] Creating Python virtual environment in .venv ...
  python -m venv .venv
  if errorlevel 1 (
    echo [ERROR] Failed to create virtual environment.
    pause
    exit /b 1
  )
)

if not exist ".venv\.deps_installed" (
  echo [2/4] Installing pinned Python dependencies from requirements.txt ...
  ".venv\Scripts\python.exe" -m pip install --upgrade pip
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
  if errorlevel 1 (
    echo [ERROR] Failed to install dependencies. Check internet connection and try again.
    pause
    exit /b 1
  )
  type nul > ".venv\.deps_installed"
) else (
  echo [2/4] Dependencies already installed in .venv.
)

echo [3/4] Checking clean demo database ...
".venv\Scripts\python.exe" seed_db.py
if errorlevel 1 (
  echo [ERROR] Database seeding failed.
  pause
  exit /b 1
)

echo.
echo [4/4] Starting PurvaPath on http://!APP_HOST!:!APP_PORT!/
echo       Press Ctrl+C in this window (or close it) to stop the server.
echo.
".venv\Scripts\python.exe" -m uvicorn app:app --host !APP_HOST! --port !APP_PORT!
