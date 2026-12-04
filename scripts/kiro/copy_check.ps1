# Run by the "Copy blocklist on save" Kiro hook when a file under frontend/src/copy is saved.
# Fails fast if any user-facing string contains a phrase from src/copy/blocklist.json.
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$tmp = 'D:\hx-tmp'
New-Item -ItemType Directory -Force $tmp | Out-Null
$env:TEMP = $tmp; $env:TMP = $tmp
Push-Location (Join-Path $root 'frontend')
$out = & node node_modules/vitest/vitest.mjs run tests/unit/copy.blocklist.test.ts --maxWorkers=1 2>&1
$code = $LASTEXITCODE
Pop-Location
if ($code -eq 0) { 'copy blocklist: PASS'; exit 0 }
'copy blocklist: FAIL'
$out | Select-String -Pattern 'blocklist|AssertionError|expected' | Select-Object -First 10 | ForEach-Object { '  ' + $_.Line }
exit 1
