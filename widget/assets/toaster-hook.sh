#!/bin/sh
# Forwards a Claude Code / Codex / Gemini CLI / Cursor hook event (JSON on stdin) to the Toaster widget.
tool="$1"
curl -fsS --noproxy '*' --max-time 2 -X POST \
  -H 'X-Toaster: 1' \
  -H 'Content-Type: application/json; charset=utf-8' \
  --data-binary @- \
  "http://127.0.0.1:47823/hook/${tool}" >/dev/null 2>&1 || true
# Hooks may parse stdout as JSON, so always print an object. Cursor's beforeSubmitPrompt expects "continue".
if [ "$tool" = "cursor" ]; then
  printf '{"continue":true}\n'
else
  printf '{}\n'
fi
