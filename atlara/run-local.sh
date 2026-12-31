#!/bin/sh
# Starts this fork's coding agent against Atlara on this computer, fully offline.
#
# Usage, from the project folder you want to work in:
#   sh <repo>/atlara/run-local.sh [--model <name>] [--stand-in] [--rebuild] [opencode arguments]
#
#   --model     the local model to use (default: the coding model Atlara chose for this machine;
#               with an older Atlara, the smallest installed model that can use tools; or set
#               ATLARA_CODE_MODEL)
#   --stand-in  use a stand-in model instead of Atlara, to try the flow (plan, challenge, apply)
#               on a machine without a model; it never edits anything
#   --rebuild   rebuild the agent even if the build looks current
#
# The first run builds the agent from this checkout (a few minutes, needs Bun) into
# packages/cli/dist; later runs rebuild only when a newer commit changes packages/ (uncommitted
# edits need --rebuild).
set -eu

here=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$here")
cli="$repo/packages/cli"

model="${ATLARA_CODE_MODEL:-}"
stand_in=0
rebuild=0
# Our options come first; everything from the first other argument on goes to the agent.
while [ $# -gt 0 ]; do
  case "$1" in
    --model) model="$2"; shift 2 ;;
    --stand-in) stand_in=1; shift ;;
    --rebuild) rebuild=1; shift ;;
    *) break ;;
  esac
done

fail() { printf '%s\n' "$1" >&2; exit 1; }

case "$(uname -s)" in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) fail "Unsupported system: $(uname -s). On Windows use run-local.ps1." ;;
esac
case "$(uname -m)" in
  arm64 | aarch64) arch=arm64 ;;
  *) arch=x64 ;;
esac
exe="$cli/dist/cli-$os-$arch/bin/atlara-code"
stamp="$exe.commit"

# --- Build, when missing or older than the last commit that changed packages/ -------------------
commit=$(git -C "$repo" log -1 --format=%H -- packages 2>/dev/null || true)
built=$(cat "$stamp" 2>/dev/null || true)
if [ "$rebuild" = 1 ] || [ ! -x "$exe" ] || { [ -n "$commit" ] && [ "$built" != "$commit" ]; }; then
  command -v bun >/dev/null 2>&1 ||
    fail "Building the agent needs Bun 1.4.4 or later on PATH. Install it from https://bun.sh, then run this again."
  echo "Building the agent from this checkout (takes a few minutes the first time)..."
  [ -d "$repo/node_modules" ] || (cd "$repo" && bun install) || fail "bun install failed."
  # Version from atlara/VERSION plus the commit; the "atlara" channel keeps sessions in their own
  # database (opencode-atlara.db), apart from any OpenCode install on the same machine.
  base=$(tr -d ' \r\n' <"$here/VERSION")
  if [ -n "$commit" ]; then version="$base-beta.g$(printf '%s' "$commit" | cut -c1-7)"; else version="$base-beta"; fi
  (cd "$cli" && OPENCODE_VERSION="$version" OPENCODE_CHANNEL=atlara bun run script/build.ts --single --skip-install --skip-web-ui) ||
    fail "The build failed (see the output above)."
  [ -x "$exe" ] || fail "The build finished but $exe is missing."
  [ -z "$commit" ] || printf '%s\n' "$commit" >"$stamp"
fi

# JSON helper: Node, else Bun.
js=$(command -v node || command -v bun || true)

# --- Model --------------------------------------------------------------------------------------
stand_in_pid=
if [ "$stand_in" = 1 ]; then
  [ -n "$js" ] || fail "The stand-in model needs Node.js or Bun on PATH."
  port=27801
  "$js" "$here/dev/stand-in-model.mjs" "$port" >/dev/null 2>&1 &
  stand_in_pid=$!
  trap 'kill "$stand_in_pid" 2>/dev/null || true' EXIT INT TERM
  base_url="http://127.0.0.1:$port/v1"
  model=stand-in
  ready=0
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    if curl -fsS -m 1 "$base_url/models" >/dev/null 2>&1; then ready=1; break; fi
    sleep 0.25
  done
  [ "$ready" = 1 ] || fail "The stand-in model did not start (is port $port in use?)."
else
  base_url="http://127.0.0.1:27734/v1"
  curl -fsS -m 3 "$base_url/models" >/dev/null 2>&1 ||
    fail "Atlara is not running on this computer. Open the Atlara app, or get it free at https://atlara.ai/download, then run this again. For cloud models, create an API key at https://cloud.atlara.ai. (Or use --stand-in to try the flow.)"
  chosen_by=you
  if [ -z "$model" ] && [ -n "$js" ]; then
    # The model Atlara chose for coding on this machine (tool-capable, sized for it).
    roles=$(curl -fsS -m 3 "http://127.0.0.1:27734/api/model-roles" 2>/dev/null || true)
    model=$(printf '%s' "$roles" | "$js" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(JSON.parse(s).coding??"")}catch{}})')
    if [ -n "$model" ]; then
      # An older Atlara may still name a model that was deleted since: keep it only if installed.
      served=$(curl -fsS -m 3 "http://127.0.0.1:27734/v1/models" 2>/dev/null || true)
      tags=$(curl -fsS -m 3 "http://127.0.0.1:11434/api/tags" 2>/dev/null || true)
      model=$(printf '%s\n%s' "$served" "$tags" | MODEL="$model" "$js" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const n=(x)=>String(x).toLowerCase().replace(/:latest$/,"");const ids=[];for(const part of s.split("\n")){try{const j=JSON.parse(part);for(const m of j.data??[])ids.push(m.id);for(const m of j.models??[])ids.push(m.name)}catch{}}const want=process.env.MODEL;process.stdout.write(ids.length===0||ids.some((id)=>n(id)===n(want))?want:"")})')
    fi
    [ -z "$model" ] || chosen_by=Atlara
  fi
  if [ -z "$model" ] && [ -n "$js" ]; then
    # An Atlara version that does not publish a coding model yet: the smallest installed model
    # that can use tools (the agent cannot work without them; small keeps it usable on a laptop).
    chosen_by="the launcher"
    tags=$(curl -fsS -m 3 "http://127.0.0.1:11434/api/tags" 2>/dev/null || true)
    model=$(printf '%s' "$tags" | "$js" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const m=(JSON.parse(s).models??[]).filter(x=>(x.capabilities??[]).includes("tools")).sort((a,b)=>a.size-b.size);process.stdout.write(m[0]?.name??"")}catch{}})')
  fi
  [ -n "$model" ] ||
    fail "No local model that can use tools is installed. Download one in the Atlara app, or pass --model <name>."
fi
echo "Model: $model, chosen by ${chosen_by:-you} ($base_url)"

# --- Run ----------------------------------------------------------------------------------------
export OPENCODE_CONFIG="$here/opencode.local.json"
# The model and address for this run, merged over the profile. Model names are plain
# identifiers (letters, digits, ".", ":", "-", "_", "/"), so they need no JSON escaping.
case "$model" in *[!A-Za-z0-9._:/-]*) fail "Unexpected characters in model name: $model" ;; esac
export OPENCODE_CONFIG_CONTENT="{\"provider\":{\"atlara\":{\"options\":{\"baseURL\":\"$base_url\"},\"models\":{\"$model\":{\"name\":\"$model\",\"tool_call\":true}}}},\"model\":\"atlara/$model\",\"disabled_providers\":[\"ollama\"]}"
export OPENCODE_DISABLE_CLAUDE_CODE_SKILLS=1   # ~/.claude skills were 57% of the system prompt
export OPENCODE_DISABLE_MODELS_FETCH=1         # no model list from models.opencode.ai
export OPENCODE_DISABLE_AUTOUPDATE=1           # no update checks
export OPENCODE_DISABLE_FREE_MODELS=1          # no OpenCode-hosted free models

# A private server for this run: the shared background service may have been started earlier with
# other settings (another model, or no offline switches) and would ignore the ones above.
private=--standalone
for arg in "$@"; do
  case "$arg" in --server* | --standalone*) private= ;; esac
done
if [ -n "$stand_in_pid" ]; then
  # Not exec: the trap must stop the stand-in model afterwards.
  "$exe" "$@" $private
else
  exec "$exe" "$@" $private
fi
