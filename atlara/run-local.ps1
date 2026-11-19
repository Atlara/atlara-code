# Starts the coding agent against Atlara on this computer, fully offline.
# Usage (from a project folder): powershell -File <repo>\atlara\run-local.ps1 [opencode arguments]
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$env:OPENCODE_CONFIG = Join-Path $here "opencode.local.json"
$env:OPENCODE_DISABLE_CLAUDE_CODE_SKILLS = "1"   # ~/.claude skills were 57% of the system prompt
$env:OPENCODE_DISABLE_MODELS_FETCH = "1"         # no model list from models.opencode.ai
$env:OPENCODE_DISABLE_AUTOUPDATE = "1"           # no update checks
$env:OPENCODE_DISABLE_FREE_MODELS = "1"          # no OpenCode-hosted free models
& opencode @args
