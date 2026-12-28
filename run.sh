#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

APP_HOST="127.0.0.1"
APP_PORT="8010"

if [[ -f ".env" ]]; then
  while IFS='=' read -r key val; do
    [[ -z "${key}" || "${key}" == \#* ]] && continue
    case "${key}" in
      APP_HOST) APP_HOST="${val}" ;;
      APP_PORT) APP_PORT="${val}" ;;
    esac
  done < ".env"
fi

PYTHON_BIN="${PYTHON_BIN:-python3}"
if ! command -v "${PYTHON_BIN}" >/dev/null 2>&1; then
  PYTHON_BIN="python"
fi

if ! command -v "${PYTHON_BIN}" >/dev/null 2>&1; then
  echo "[ERROR] Python 3.11+ is required but was not found on PATH."
  exit 1
fi

if [[ ! -x ".venv/bin/python" ]]; then
  echo "[1/4] Creating Python virtual environment in .venv ..."
  "${PYTHON_BIN}" -m venv .venv
fi

if [[ ! -f ".venv/.deps_installed" ]]; then
  echo "[2/4] Installing pinned Python dependencies from requirements.txt ..."
  ".venv/bin/python" -m pip install --upgrade pip
  ".venv/bin/python" -m pip install -r requirements.txt
  touch ".venv/.deps_installed"
else
  echo "[2/4] Dependencies already installed in .venv."
fi

echo "[3/4] Checking clean demo database ..."
".venv/bin/python" seed_db.py

echo ""
echo "[4/4] Starting PurvaPath on http://${APP_HOST}:${APP_PORT}/"
echo "      Press Ctrl+C in this terminal to stop the server."
echo ""
exec ".venv/bin/python" -m uvicorn app:app --host "${APP_HOST}" --port "${APP_PORT}"
