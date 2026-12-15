#!/bin/bash
set -e
cd "$(dirname "$0")"
echo 'LM STUDIO DEVELOPMENT TEST: first load a model, start the localhost server.'
node scripts/local-quickstart.mjs --count 6 --max-minutes 60
zip -q -r LOCAL_RESULTS_TO_SHARE.zip runs/exploratory-local-* config/local-study-*.json
echo 'Created LOCAL_RESULTS_TO_SHARE.zip'
