# Forwards a Claude Code / Codex / Gemini CLI / Cursor hook event (JSON on stdin) to the Toaster widget.
param([string]$Tool)
$ErrorActionPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.Encoding]::UTF8
$payload = [Console]::In.ReadToEnd()
try {
  Invoke-WebRequest -UseBasicParsing -Method Post -Uri "http://127.0.0.1:47823/hook/$Tool" `
    -Headers @{ 'X-Toaster' = '1' } -ContentType 'application/json; charset=utf-8' `
    -Body ([Text.Encoding]::UTF8.GetBytes($payload)) -TimeoutSec 2 | Out-Null
} catch {}
# Hooks may parse stdout as JSON, so always print an object. Cursor's beforeSubmitPrompt expects "continue".
if ($Tool -eq 'cursor') { '{"continue":true}' } else { '{}' }
