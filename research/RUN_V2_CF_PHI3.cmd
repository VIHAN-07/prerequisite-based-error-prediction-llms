@echo off
setlocal
cd /d "%~dp0"
echo DATASET V2 C/F DEVELOPMENT PILOT -- Phi-3 Mini, NOT CONFIRMATORY
lms ps
echo Verify ONLY phi-3-mini-4k-instruct is loaded with full GPU offload.
pause
node scripts/rtx3050-cf-calibrate.mjs --mode dry-run --questions review/v2-cf-72-new-probes-QUESTIONS.jsonl --model phi-3-mini-4k-instruct --max-calls 6
node scripts/rtx3050-v2-cf-target-repeats.mjs --mode dry-run --model phi-3-mini-4k-instruct --max-calls 6
choice /M "Run development-only Phi-3 probe AND target inference now"
if errorlevel 2 exit /b 0
node scripts/rtx3050-cf-calibrate.mjs --mode live --questions review/v2-cf-72-new-probes-QUESTIONS.jsonl --model phi-3-mini-4k-instruct --out runs/v2-cf-phi-probes --max-calls 72 --max-tokens 2048 --quantization Q4_K_M --context-length 4096 --thinking OFF --authorize-local I_AUTHORIZE_LOCAL_INFERENCE
if errorlevel 1 goto error
node scripts/rtx3050-v2-cf-target-repeats.mjs --mode live --model phi-3-mini-4k-instruct --out runs/v2-cf-phi-targets --max-calls 36 --max-tokens 2048 --quantization Q4_K_M --context-length 4096 --thinking OFF --backend NVIDIA_CUDA_2.54.0 --authorize-local I_AUTHORIZE_LOCAL_INFERENCE
if errorlevel 1 goto error
node scripts/rtx3050-cf-grade-v2.mjs --run runs/v2-cf-phi-probes --questions review/v2-cf-72-new-probes-QUESTIONS.jsonl --keys review/v2-cf-72-new-probes-PRIVATE-KEYS.json
if errorlevel 1 goto error
node scripts/v2-cf-analyze.mjs --probe-run runs/v2-cf-phi-probes --target-run runs/v2-cf-phi-targets --out runs/v2-cf-phi-analysis
if errorlevel 1 goto error
echo Phi pilot completed. See runs\v2-cf-phi-analysis\REPORT.md
pause
exit /b 0
:error
echo STOP: an error occurred. Do not modify or delete the run folders. Share this window's output.
pause
exit /b 1
