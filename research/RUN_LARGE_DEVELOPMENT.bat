@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js 20+ is required. Install it and run again.
  pause
  exit /b 1
)
if "%LM_STUDIO_BASE_URL%"=="" set "LM_STUDIO_BASE_URL=http://127.0.0.1:1234/v1"
if "%LOCAL_STUDY_SEED%"=="" set "LOCAL_STUDY_SEED=local-20261025-development-120-v1"
if "%LOCAL_STUDY_COUNT%"=="" set "LOCAL_STUDY_COUNT=120"
if "%LOCAL_MAX_MINUTES%"=="" set "LOCAL_MAX_MINUTES=480"
if "%LOCAL_MAX_CALLS%"=="" set "LOCAL_MAX_CALLS=120"
echo =====================================================
echo  LARGE LOCAL DEVELOPMENT FEASIBILITY - NOT FINAL C/F
echo =====================================================
echo This laptop will generate up to %LOCAL_STUDY_COUNT% mathematical answers.
echo API: %LM_STUDIO_BASE_URL%
echo Max calls this invocation: %LOCAL_MAX_CALLS%, maximum minutes: %LOCAL_MAX_MINUTES%.
echo Leave the laptop plugged in, awake, and reasonably cooled.
echo Check model ID via: powershell -Command "(Invoke-RestMethod '%LM_STUDIO_BASE_URL%/models').data.id"
echo If multiple models are available, set LM_STUDIO_MODEL_ID to the desired exact ID.
echo Results checkpoint after every completed request. Re-run this launcher with
 echo the SAME settings to resume. Changing weights, thinking or context requires a NEW run.
echo This uses NO paid API calls but consumes GPU time/electricity.
echo.
set /p CONFIRM=Type RUN to authorize a local development run, or anything else to cancel: 
if /I not "%CONFIRM%"=="RUN" (
  echo Canceled without inference.
  exit /b 0
)
node scripts/local-quickstart.mjs --count %LOCAL_STUDY_COUNT% --max-calls %LOCAL_MAX_CALLS% --max-minutes %LOCAL_MAX_MINUTES% --seed %LOCAL_STUDY_SEED%
set "STUDY_EXIT=%ERRORLEVEL%"
node scripts/local-development-report.mjs
if errorlevel 1 echo NOTE: summary report failed; raw ledgers remain available.
call "%~dp0EXPORT_LOCAL_RESULTS.bat"
echo.
if not "%STUDY_EXIT%"=="0" (
  echo Run stopped with an error. See messages above. Raw results were exported.
) else (
  echo Development run finished or paused at a configured limit.
  echo Send LOCAL_RESULTS_TO_SHARE.zip for independent answer adjudication.
)
pause
exit /b %STUDY_EXIT%
