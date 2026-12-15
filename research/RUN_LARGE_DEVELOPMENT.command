#!/bin/bash
set -uo pipefail
cd "$(dirname "$0")"
export LM_STUDIO_BASE_URL="${LM_STUDIO_BASE_URL:-http://127.0.0.1:1234/v1}"
export LOCAL_STUDY_SEED="${LOCAL_STUDY_SEED:-local-20261025-development-120-v1}"
export LOCAL_STUDY_COUNT="${LOCAL_STUDY_COUNT:-120}"
export LOCAL_MAX_MINUTES="${LOCAL_MAX_MINUTES:-480}"
export LOCAL_MAX_CALLS="${LOCAL_MAX_CALLS:-120}"
echo 'LARGE LOCAL DEVELOPMENT FEASIBILITY: NOT FINAL C/F HYPOTHESIS TEST'
echo "API: $LM_STUDIO_BASE_URL | target calls: $LOCAL_STUDY_COUNT | minutes cap: $LOCAL_MAX_MINUTES"
echo 'Set LM_STUDIO_MODEL_ID for multiple models. Keep the machine plugged in and awake.'
read -r -p 'Type RUN to authorize local inference: ' choice
if [[ "$choice" != 'RUN' ]]; then echo 'Canceled'; exit 0; fi
node scripts/local-quickstart.mjs --count "$LOCAL_STUDY_COUNT" --max-calls "$LOCAL_MAX_CALLS" --max-minutes "$LOCAL_MAX_MINUTES" --seed "$LOCAL_STUDY_SEED"
status=$?
node scripts/local-development-report.mjs || true
zip -q -r LOCAL_RESULTS_TO_SHARE.zip runs/exploratory-local-* config/local-study-*.json runs/LOCAL_DEVELOPMENT_SUMMARY.* || true
echo 'Send LOCAL_RESULTS_TO_SHARE.zip to the research coordinator.'
exit "$status"
