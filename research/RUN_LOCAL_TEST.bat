@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: Install Node.js 20 or newer, then reopen this launcher.
  pause
  exit /b 1
)
echo LM STUDIO DEVELOPMENT TEST - no paid API calls
 echo Load ONE model in LM Studio and start Local Server on localhost:1234.
 echo This run uses your GPU and may take substantial time.
 echo To select among multiple models set LM_STUDIO_MODEL_ID first.
echo.
node scripts/local-quickstart.mjs --count 6 --max-minutes 60
if errorlevel 1 (
  echo Experiment stopped or failed. See messages above. Existing ledgers are kept for resume.
) else (
  echo Experiment run finished. Export the results with EXPORT_LOCAL_RESULTS.bat.
  call "%~dp0EXPORT_LOCAL_RESULTS.bat"
)
pause
