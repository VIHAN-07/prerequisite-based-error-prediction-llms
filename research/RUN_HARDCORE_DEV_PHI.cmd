@echo off
setlocal
cd /d "%~dp0"
echo =============================================================
echo HARDCORE GSM8K DEVELOPMENT - PHI-3 MINI
echo Frozen 24 targets / 240 AI requests per model.
echo Model must ALREADY be loaded on LM Studio NVIDIA CUDA.
echo Temperature stops automatically at 82 Celsius.
echo Not a proof of the original skill-level C/F hypothesis.
echo =============================================================
choice /C YN /M "Authorize local PHI-3 MINI development inference"
if errorlevel 2 exit /b 0
node scripts/hardcore-run.mjs --mode live --phase development --model phi-3-mini-4k-instruct --out runs/hardcore-dev-phi --max-requests 240 --max-tokens 2048 --max-minutes 480 --context-length 4096 --thinking OFF --quantization Q4_K_M --gpu-stop-temperature 82 --authorize-local I_AUTHORIZE_LOCAL_INFERENCE
if errorlevel 1 goto :failure
node scripts/hardcore-analyze.mjs --run runs/hardcore-dev-phi
if errorlevel 1 goto :failure
pause
exit /b 0
:failure
echo Problem detected. Preserve run folder and share its logs.
pause
exit /b 1
