@echo off
setlocal
cd /d "%~dp0"
echo.
echo ================================================================
echo  V2 C/F OVERNIGHT -- PHI-3 MINI, THEN QWEN3 4B
echo  216 local model requests: 72 probes + 36 targets per model.
echo  Runs unattended after this one confirmation. Development only.
echo  Your laptop must be plugged in with its lid OPEN and clear vents.
echo  Ensure LM Studio Model Server is ON at http://127.0.0.1:1234.
echo  Original logs and runs are preserved in separate timestamped folders.
echo ================================================================
echo.
choice /C YN /M "Authorize both local model runs overnight"
if errorlevel 2 (
  echo Cancelled; no model requests sent.
  exit /b 0
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\run-v2-cf-overnight.ps1"
set RC=%errorlevel%
echo.
if not "%RC%"=="0" (
  echo OVERNIGHT RUN STOPPED. See runs\overnight-...\SUMMARY.md and session.log.
) else (
  echo Both local pilots completed. Read the generated reports; not confirmatory evidence.
)
echo The CMD window can now be closed. Exit code: %RC%
pause
exit /b %RC%
