#!/bin/sh
# Starts the coding agent against Atlara on this computer, fully offline.
# Usage (from a project folder): sh <repo>/atlara/run-local.sh [opencode arguments]
here=$(cd "$(dirname "$0")" && pwd)
export OPENCODE_CONFIG="$here/opencode.local.json"
export OPENCODE_DISABLE_CLAUDE_CODE_SKILLS=1   # ~/.claude skills were 57% of the system prompt
export OPENCODE_DISABLE_MODELS_FETCH=1         # no model list from models.opencode.ai
export OPENCODE_DISABLE_AUTOUPDATE=1           # no update checks
export OPENCODE_DISABLE_FREE_MODELS=1          # no OpenCode-hosted free models
exec opencode "$@"
