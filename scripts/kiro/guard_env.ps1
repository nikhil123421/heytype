# PreToolUse guard run by the "Confirm secret-file edits" Kiro hook.
# Reads the tool call (JSON) from stdin. If the write targets a .env file
# (never .env.example), asks the user to confirm instead of writing silently.
$raw = [Console]::In.ReadToEnd()
if ($raw -match '(?i)\.env(\\\\|/|")' -and $raw -notmatch '(?i)\.env\.example') {
    $decision = @{
        hookSpecificOutput = @{
            permissionDecision       = 'ask'
            permissionDecisionReason = 'This edits a .env file that holds secrets (DATABASE_URL, TOKEN_HASH_KEY). Confirm the change, and never paste its values into chat.'
        }
    }
    $decision | ConvertTo-Json -Compress -Depth 4
}
exit 0
