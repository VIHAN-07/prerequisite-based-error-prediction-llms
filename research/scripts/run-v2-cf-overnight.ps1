# V2 C/F local overnight pilot - sequential, unattended, user-authorized runs.
# Never changes original model logs; creates timestamped directories and a results ZIP.
# Model IDs, token budgets, and data hashes remain bound to the project files.
$ErrorActionPreference = 'Stop'
Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$root = (Get-Location).Path
$tag = Get-Date -Format 'yyyyMMdd-HHmmss'
$sessionDir = Join-Path $root "runs\overnight-$tag"
New-Item -ItemType Directory -Path $sessionDir -Force | Out-Null
$sessionLog = Join-Path $sessionDir 'session.log'
$summaryFile = Join-Path $sessionDir 'SUMMARY.md'
$envFile = Join-Path $sessionDir 'environment.txt'
$resultsZip = Join-Path $root "V2_CF_OVERNIGHT_${tag}_RESULTS.zip"
$stage = 'PREFLIGHT'
$runDirectories = New-Object 'System.Collections.Generic.List[string]'
$reportDirectories = New-Object 'System.Collections.Generic.List[string]'

function Note([string]$message) {
    $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
    $line = "[$stamp] $message"
    Write-Host $line
    Add-Content -LiteralPath $sessionLog -Value $line -Encoding UTF8
}
function Exec([string]$program, [string[]]$arguments, [switch]$AllowFailure) {
    Note ("COMMAND: " + $program + ' ' + ($arguments -join ' '))
    # Windows PowerShell 5.1 can promote a native CLI's stderr text into a
    # terminating error when $ErrorActionPreference is Stop. For example,
    # `lms unload --all` reports "No models to unload." via stderr and returns
    # non-zero even though the desired empty state has already been reached.
    # Capture all native output first, then use the actual process exit code.
    $previousPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        & $program @arguments 2>&1 | ForEach-Object {
            $s = $_.ToString()
            Write-Host $s
            Add-Content -LiteralPath $sessionLog -Value $s -Encoding UTF8
        }
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previousPreference
    }
    if ($code -ne 0) {
        if ($AllowFailure) { Note "WARNING: nonzero exit code $code (allowed)." }
        else { throw "$program failed in stage $stage with exit code $code. See $sessionLog" }
    }
}
function Snapshot([string]$label) {
    Note "GPU SNAPSHOT: $label"
    Exec 'nvidia-smi' @('--query-gpu=temperature.gpu,memory.used,memory.total,utilization.gpu,power.draw','--format=csv,noheader,nounits')
}
function Require-GPU() {
    $raw = @(& nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits 2>&1)
    if ($LASTEXITCODE -ne 0 -or $raw.Count -eq 0) { throw 'Cannot read RTX 3050 NVIDIA memory. Refusing to start CPU-only inference.' }
    $first = $raw[0].ToString().Trim()
    if ($first -notmatch '^(\d+)') { throw "Could not parse NVIDIA VRAM used from: $first" }
    $memory = [int]$Matches[1]
    Note "NVIDIA VRAM used immediately after load: $memory MiB"
    if ($memory -lt 700) { throw 'NVIDIA VRAM allocation is below 700 MiB. Full GPU offload is not verified; aborting.' }
}
function Check-API([string]$model) {
    $models = Invoke-RestMethod -Uri 'http://127.0.0.1:1234/v1/models' -TimeoutSec 15 -Method Get
    $ids = @($models.data | ForEach-Object { $_.id })
    Note ('Local server model IDs: ' + ($ids -join ', '))
    if ($model -notin $ids) { throw "Expected $model not present in local /models. Aborting." }
}
function Run-Model([string]$short, [string]$model, [string]$context, [string]$thinking, [int]$targetTokens) {
    $script:stage = "MODEL_${short}_LOAD"
    Note "===== ${short}: loading ONLY $model on CUDA ====="
    Exec $script:lms @('unload','--all') -AllowFailure
    Exec $script:lms @('runtime','select','llama.cpp-win-x86_64-nvidia-cuda-avx2@2.54.0')
    Exec $script:lms @('load',$model,'--gpu','max','--context-length',$context)
    Snapshot "$short model loaded"
    Require-GPU
    Check-API $model
    $probeDir = "runs/v2-cf-$short-probes-$tag"
    $targetDir = "runs/v2-cf-$short-targets-$tag"
    $analysisDir = "runs/v2-cf-$short-analysis-$tag"
    $script:runDirectories.Add((Join-Path $root $probeDir))
    $script:runDirectories.Add((Join-Path $root $targetDir))
    $script:reportDirectories.Add((Join-Path $root $analysisDir))
    $script:stage = "MODEL_${short}_PROBES"
    Note "===== ${short}: 72 standalone C/F probes ====="
    Exec $script:node @('scripts/rtx3050-cf-calibrate.mjs','--mode','live',
      '--questions','review/v2-cf-72-new-probes-QUESTIONS.jsonl',
      '--model',$model,'--out',$probeDir,'--max-calls','72','--max-tokens','2048',
      '--max-minutes','480','--timeout-seconds','600','--temperature','0',
      '--quantization','Q4_K_M','--context-length',$context,'--thinking',$thinking,
      '--authorize-local','I_AUTHORIZE_LOCAL_INFERENCE')
    $script:stage = "MODEL_${short}_TARGETS"
    Note "===== ${short}: 36 independent target responses ====="
    Exec $script:node @('scripts/rtx3050-v2-cf-target-repeats.mjs','--mode','live',
      '--model',$model,'--out',$targetDir,'--max-calls','36','--max-tokens',"$targetTokens",
      '--timeout-seconds','900','--temperature','0','--quantization','Q4_K_M',
      '--context-length',$context,'--thinking',$thinking,'--backend','NVIDIA_CUDA_2.54.0',
      '--authorize-local','I_AUTHORIZE_LOCAL_INFERENCE')
    $script:stage = "MODEL_${short}_GRADE"
    Note "===== ${short}: offline grading ====="
    Exec $script:node @('scripts/rtx3050-cf-grade-v2.mjs','--run',$probeDir,
      '--questions','review/v2-cf-72-new-probes-QUESTIONS.jsonl',
      '--keys','review/v2-cf-72-new-probes-PRIVATE-KEYS.json')
    $script:stage = "MODEL_${short}_ANALYSIS"
    Note "===== ${short}: exploratory C/F analysis (not confirmatory) ====="
    Exec $script:node @('scripts/v2-cf-analyze.mjs','--probe-run',$probeDir,
      '--target-run',$targetDir,'--out',$analysisDir)
    # The runner can exit 0 while individual HTTP requests failed; mark this clearly.
    foreach ($entry in @(@{ path=$probeDir; expected=72 }, @{ path=$targetDir; expected=36 })) {
        $ledger = Join-Path $root ($entry.path + '/responses.jsonl')
        $ev = @(Get-Content -LiteralPath $ledger | Where-Object { $_.Trim() } | ForEach-Object { $_ | ConvertFrom-Json })
        $terminal = @($ev | Where-Object { $_.status -in @('finished','failed') })
        $failed = @($terminal | Where-Object { $_.status -eq 'failed' })
        $truncated = @($terminal | Where-Object { $_.finish_reason -eq 'length' })
        $unhandled = @($terminal | Where-Object { $_.status -eq 'finished' -and $_.finish_reason -notin @('stop','length') })
        Note "$short $($entry.path): completed=$($terminal.Count)/$($entry.expected), API failures=$($failed.Count), truncated=$($truncated.Count), unusual finish=$($unhandled.Count)"
        if ($terminal.Count -ne $entry.expected -or $failed.Count -gt 0 -or $unhandled.Count -gt 0) {
            throw "Incomplete or failed $short run ($($entry.path)). Evidence preserved. See log."
        }
        if ($truncated.Count -gt 0) { Note "WARNING: $($truncated.Count) truncated $short responses are NOT mathematical errors; analysis excludes them." }
    }
    Snapshot "$short completed"
    Note "$short analysis: $analysisDir/REPORT.md"
}
function Package-Available() {
    $items = @($sessionDir)
    foreach ($p in @($runDirectories.ToArray()) + @($reportDirectories.ToArray())) {
        if (Test-Path -LiteralPath $p) { $items += $p }
    }
    if ($items.Count -gt 0) {
        if (Test-Path -LiteralPath $resultsZip) { Remove-Item -LiteralPath $resultsZip -Force }
        Compress-Archive -LiteralPath $items -DestinationPath $resultsZip -CompressionLevel Optimal -Force
        Note "RESULTS ZIP: $resultsZip"
    }
}

try {
    $script:lms = if (Get-Command lms.cmd -ErrorAction SilentlyContinue) { 'lms.cmd' } else { 'lms' }
    $script:node = 'node.exe'
    Note 'START - user-authorized local, sequential DEVELOPMENT-ONLY runs; not a confirmatory paper.'
    Note "Folder: $root"
    Note "Session ID: $tag"
    Note 'Keep laptop plugged in, lid open, vents clear. Auto-sleep inhibition cannot override lid-close or shutdown.'
    $envText = @("Timestamp: $(Get-Date -Format o)", "Root: $root", 'Intended runtime: llama.cpp-win-x86_64-nvidia-cuda-avx2@2.54.0', 'Inference: local LM Studio', 'AI-authored new probes, not human signed; postselected 12 targets')
    $envText | Set-Content -LiteralPath $envFile -Encoding UTF8
    Exec $script:node @('--version')
    Exec 'npm.cmd' @('test')
    Exec 'npm.cmd' @('run','reviewer:reproduce')
    $stage='DRY_RUN'
    Exec $script:node @('scripts/rtx3050-cf-calibrate.mjs','--mode','dry-run',
        '--questions','review/v2-cf-72-new-probes-QUESTIONS.jsonl','--max-calls','6')
    Exec $script:node @('scripts/rtx3050-v2-cf-target-repeats.mjs','--mode','dry-run','--max-calls','6')
    Exec $script:lms @('runtime','ls')
    # Avoid automatic Windows sleep during processing; leave display free to turn off.
    try {
        Add-Type -Namespace V2Overnight -Name NativePower -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("kernel32.dll")]
public static extern uint SetThreadExecutionState(uint esFlags);
'@ -ErrorAction Stop
        [void][V2Overnight.NativePower]::SetThreadExecutionState([uint32]2147483649)
        Note 'Windows system sleep inhibited while this script runs (not lid-close/shutdown).'
    } catch { Note ('Sleep inhibition unavailable: ' + $_.Exception.Message) }
    Run-Model 'phi' 'phi-3-mini-4k-instruct' '4096' 'OFF' 2048
    Run-Model 'qwen' 'qwen/qwen3-4b' '8192' 'UNVERIFIED' 4096
    $stage='POSTFLIGHT'
    Exec 'npm.cmd' @('test')
    $phiJson = Get-Content -LiteralPath (Join-Path $root "runs/v2-cf-phi-analysis-$tag/analysis.json") -Raw | ConvertFrom-Json
    $qwenJson = Get-Content -LiteralPath (Join-Path $root "runs/v2-cf-qwen-analysis-$tag/analysis.json") -Raw | ConvertFrom-Json
    $lines = @('# Overnight V2 C/F development-pilot run', '', "Completed on: $(Get-Date -Format o)", '',
      '- Status: both local models executed, graded, and analysed (see individual reports).',
      '- **Not a confirmatory study and not automatic publication validation.**',
      '- 12 post-selected target IDs; 72 AI-drafted C/F probes per model.',
      '- New probe reviewer sign-off and difficulty matching remain outstanding.', '',
      '## Model-level results', '',
      "- Phi: paired evaluable $($phiJson.paired_evaluable)/12, target errors $($phiJson.errors), AP(C)=$($phiJson.AUPRC_C), AP(F)=$($phiJson.AUPRC_F), delta=$($phiJson.delta_AP_C_minus_F)",
      "- Qwen: paired evaluable $($qwenJson.paired_evaluable)/12, target errors $($qwenJson.errors), AP(C)=$($qwenJson.AUPRC_C), AP(F)=$($qwenJson.AUPRC_F), delta=$($qwenJson.delta_AP_C_minus_F)", '',
      "- Phi: runs/v2-cf-phi-analysis-$tag/REPORT.md",
      "- Qwen: runs/v2-cf-qwen-analysis-$tag/REPORT.md",
      "- Raw logs: runs/overnight-$tag/session.log", '',
      'Blank/non-estimable metrics indicate insufficient variation or incomplete evaluable cases.',
      'Do not turn model-level advantages into prerequisite-prediction conclusions without reviewing the actual reports and item-level outputs.')
    $lines | Set-Content -LiteralPath $summaryFile -Encoding UTF8
    Note 'SUCCESS: both model pipelines finished. Inspect REPORT.md for actual numbers and non-estimable cases.'
    Package-Available
    Exec $script:lms @('unload','--all') -AllowFailure
    Note "FINAL RESULTS ZIP: $resultsZip"
    exit 0
} catch {
    Note "STOP at $stage - $($_.Exception.Message)"
    @('# Overnight run stopped safely', '', "Stage: $stage", '', "Reason: $($_.Exception.Message)", '',
      'Partial raw records are preserved. Do not edit events or delete lock files while a process remains active.',
      'Consult session.log and share the partial result ZIP for troubleshooting.') | Set-Content -LiteralPath $summaryFile -Encoding UTF8
    try { Package-Available } catch { Note "Could not package partial output: $($_.Exception.Message)" }
    exit 1
} finally {
    try { [void][V2Overnight.NativePower]::SetThreadExecutionState([uint32]2147483648) } catch {}
}
