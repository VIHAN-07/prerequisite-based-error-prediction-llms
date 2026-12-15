@echo off
setlocal
cd /d "%~dp0"
echo DATASET V2 C/F DEVELOPMENT PILOT -- Qwen3 4B, NOT CONFIRMATORY
lms ps
echo Verify ONLY qwen/qwen3-4b is loaded with full GPU offload.
pause
node scripts/rtx3050-cf-calibrate.mjs --mode dry-run --questions review/v2-cf-72-new-probes-QUESTIONS.jsonl --model qwen/qwen3-4b --max-calls 6
node scripts/rtx3050-v2-cf-target-repeats.mjs --mode dry-run --model qwen/qwen3-4b --max-calls 6
choice /M "Run development-only Qwen probe AND target inference now"
if errorlevel 2 exit /b 0
node scripts/rtx3050-cf-calibrate.mjs --mode live --questions review/v2-cf-72-new-probes-QUESTIONS.jsonl --model qwen/qwen3-4b --out runs/v2-cf-qwen-probes --max-calls 72 --max-tokens 2048 --quantization Q4_K_M --context-length 8192 --thinking UNVERIFIED --authorize-local I_AUTHORIZE_LOCAL_INFERENCE
if errorlevel 1 goto error
node scripts/rtx3050-v2-cf-target-repeats.mjs --mode live --model qwen/qwen3-4b --out runs/v2-cf-qwen-targets --max-calls 36 --max-tokens 4096 --quantization Q4_K_M --context-length 8192 --thinking UNVERIFIED --backend NVIDIA_CUDA_2.54.0 --authorize-local I_AUTHORIZE_LOCAL_INFERENCE
if errorlevel 1 goto error
node scripts/rtx3050-cf-grade-v2.mjs --run runs/v2-cf-qwen-probes --questions review/v2-cf-72-new-probes-QUESTIONS.jsonl --keys review/v2-cf-72-new-probes-PRIVATE-KEYS.json
if errorlevel 1 goto error
node scripts/v2-cf-analyze.mjs --probe-run runs/v2-cf-qwen-probes --target-run runs/v2-cf-qwen-targets --out runs/v2-cf-qwen-analysis
if errorlevel 1 goto error
echo Qwen pilot completed. See runs\v2-cf-qwen-analysis\REPORT.md
pause
exit /b 0
:error
echo STOP: an error occurred. Do not modify or delete the run folders. Share this window's output.
pause
exit /b 1
