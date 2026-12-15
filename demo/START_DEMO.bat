@echo off
setlocal
cd /d "%~dp0"
title PICT Phase-I Research Demonstration
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20 or newer was not found.
  echo Opening the complete offline demo instead. Live inference requires Node.js.
  start "" "%~dp0OFFLINE_DEMO.html"
  pause
  exit /b 0
)
if not defined BE_DEMO_PORT set BE_DEMO_PORT=8765
echo Starting local server on http://127.0.0.1:%BE_DEMO_PORT%/
echo Keep this window open. Press Ctrl+C to stop.
node server.mjs --open
echo.
echo The server stopped. The offline demo is still available.
pause
