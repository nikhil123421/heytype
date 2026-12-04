# Quality gate run by the "Check after task" Kiro hook (PostTaskExec).
# Runs the backend hermetic suite and the frontend typecheck, prints a short summary,
# and never touches the real database (inherited DB variables are cleared first).
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$tmp = 'D:\hx-tmp'
New-Item -ItemType Directory -Force $tmp | Out-Null
$env:TEMP = $tmp; $env:TMP = $tmp

Remove-Item Env:DATABASE_URL, Env:TOKEN_HASH_KEY, Env:HEXTYPE_SKIP_DB, Env:CORS_ORIGINS, Env:HEXTYPE_ENV_FILE, Env:HEXTYPE_INTEGRATION_DB -ErrorAction SilentlyContinue

$failed = $false

Push-Location (Join-Path $root 'backend')
$py = & .\.venv\Scripts\python.exe -m pytest -q -p no:warnings -p no:cacheprovider 2>&1
$pyCode = $LASTEXITCODE
Pop-Location
$pySummary = ($py | Select-String -Pattern '\d+ (passed|failed)' | Select-Object -Last 1).Line
"backend: " + $(if ($pySummary) { $pySummary.Trim() } else { 'no summary' })
if ($pyCode -ne 0) {
    $failed = $true
    $py | Select-String -Pattern '^(FAILED|ERROR) ' | Select-Object -First 15 | ForEach-Object { '  ' + $_.Line }
}

Push-Location (Join-Path $root 'frontend')
$ts = & node node_modules/typescript/bin/tsc --noEmit 2>&1
$tsCode = $LASTEXITCODE
Pop-Location
if ($tsCode -eq 0) { 'frontend typecheck: clean' } else {
    $failed = $true
    'frontend typecheck: errors'
    $ts | Select-Object -First 15 | ForEach-Object { '  ' + $_ }
}

if ($failed) { 'RESULT: FAIL. Fix these before marking further tasks complete.'; exit 1 }
'RESULT: PASS'
exit 0
