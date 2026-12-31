# Starts this fork's coding agent against Atlara on this computer, fully offline.
#
# Usage, from the project folder you want to work in:
#   powershell -File <repo>\atlara\run-local.ps1 [-Model <name>] [-StandIn] [-Rebuild] [opencode arguments]
#
#   -Model    the local model to use (default: the coding model Atlara chose for this machine;
#             with an older Atlara, the smallest installed model that can use tools; or set
#             ATLARA_CODE_MODEL)
#   -StandIn  use a stand-in model instead of Atlara, to try the flow (plan, challenge, apply)
#             on a machine without a model; it never edits anything
#   -Rebuild  rebuild the agent even if the build looks current
#
# The first run builds the agent from this checkout (a few minutes, needs Bun) into
# packages\cli\dist; later runs rebuild only when a newer commit changes packages\ (uncommitted
# edits need -Rebuild).
[CmdletBinding(PositionalBinding = $false)]  # so "run <message>" is passed through, not read as -Model
param(
  [string]$Model = $env:ATLARA_CODE_MODEL,
  [switch]$StandIn,
  [switch]$Rebuild,
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest = @()
)
$ErrorActionPreference = "Stop"

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = Split-Path -Parent $here
$cli = Join-Path $repo "packages\cli"
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
$exe = Join-Path $cli "dist\cli-windows-$arch\bin\atlara-code.exe"
$stamp = "$exe.commit"

function Stop-Launcher([string]$message) {
  Write-Host $message -ForegroundColor Red
  exit 1
}

# --- Build, when missing or older than the last commit that changed packages\ --------------------
$commit = $null
if (Get-Command git -ErrorAction SilentlyContinue) {
  $commit = (& git -C $repo log -1 --format=%H -- packages 2>$null)
}
$built = if (Test-Path $stamp) { (Get-Content $stamp -Raw).Trim() } else { $null }
if ($Rebuild -or -not (Test-Path $exe) -or ($commit -and $built -ne $commit)) {
  if (-not (Get-Command bun -ErrorAction SilentlyContinue)) {
    Stop-Launcher "Building the agent needs Bun 1.4.4 or later on PATH. Install it from https://bun.sh, then run this again."
  }
  # Windows cannot replace a program that is running, and the build clears the whole dist folder.
  $dist = Join-Path $cli "dist"
  $running = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($dist, [StringComparison]::OrdinalIgnoreCase) }
  if ($running) {
    Stop-Launcher "Atlara Code needs rebuilding, but an older copy is still open. Close the other Atlara Code windows, then run this again."
  }
  Write-Host "Building the agent from this checkout (takes a few minutes the first time)..."
  Push-Location $repo
  try {
    if (-not (Test-Path (Join-Path $repo "node_modules"))) {
      & bun install
      if ($LASTEXITCODE -ne 0) { Stop-Launcher "bun install failed." }
    }
    Push-Location $cli
    try {
      # Version from atlara\VERSION plus the commit; the "atlara" channel keeps sessions in their
      # own database (opencode-atlara.db), apart from any OpenCode install on the same machine.
      $base = (Get-Content (Join-Path $here "VERSION") -Raw).Trim()
      $env:OPENCODE_VERSION = if ($commit) { "$base-beta.g$($commit.Substring(0, 7))" } else { "$base-beta" }
      $env:OPENCODE_CHANNEL = "atlara"
      & bun run script/build.ts --single --skip-install --skip-web-ui
      if ($LASTEXITCODE -ne 0) { Stop-Launcher "The build failed (see the output above)." }
    } finally { Pop-Location }
  } finally { Pop-Location }
  if (-not (Test-Path $exe)) { Stop-Launcher "The build finished but $exe is missing." }
  if ($commit) { Set-Content -Path $stamp -Value $commit -Encoding ascii }
}

# --- Model --------------------------------------------------------------------------------------
$standInProcess = $null
if ($StandIn) {
  $runtime = Get-Command node -ErrorAction SilentlyContinue
  if (-not $runtime) { $runtime = Get-Command bun -ErrorAction SilentlyContinue }
  if (-not $runtime) { Stop-Launcher "The stand-in model needs Node.js or Bun on PATH." }
  $port = 27801
  $standInProcess = Start-Process -FilePath $runtime.Source `
    -ArgumentList @((Join-Path $here "dev\stand-in-model.mjs"), $port) -WindowStyle Hidden -PassThru
  $baseURL = "http://127.0.0.1:$port/v1"
  $Model = "stand-in"
  $ready = $false
  foreach ($attempt in 1..20) {
    try { Invoke-RestMethod -Uri "$baseURL/models" -TimeoutSec 1 | Out-Null; $ready = $true; break }
    catch { Start-Sleep -Milliseconds 250 }
  }
  if (-not $ready) {
    Stop-Process -Id $standInProcess.Id -Force -ErrorAction SilentlyContinue
    Stop-Launcher "The stand-in model did not start (is port $port in use?)."
  }
} else {
  $baseURL = "http://127.0.0.1:27734/v1"
  try { Invoke-RestMethod -Uri "$baseURL/models" -TimeoutSec 3 | Out-Null }
  catch { Stop-Launcher "Atlara is not running on this computer. Open the Atlara app, or get it free at https://atlara.ai/download, then run this again. For cloud models, create an API key at https://cloud.atlara.ai. (Or use -StandIn to try the flow.)" }
  $chosenBy = "you"
  if (-not $Model) {
    # The model Atlara chose for coding on this machine (tool-capable, sized for it).
    try {
      $Model = (Invoke-RestMethod -Uri "http://127.0.0.1:27734/api/model-roles" -TimeoutSec 3).coding
      # An older Atlara may still name a model that was deleted since: keep it only if installed.
      if ($Model) {
        $installed = @()
        try { $installed += @((Invoke-RestMethod -Uri "http://127.0.0.1:27734/v1/models" -TimeoutSec 3).data | ForEach-Object { $_.id }) } catch { }
        try { $installed += @((Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 3).models | ForEach-Object { $_.name }) } catch { }
        $norm = { param($id) $id.ToLower() -replace ':latest$', '' }
        if ($installed.Count -gt 0 -and -not ($installed | Where-Object { (& $norm $_) -eq (& $norm $Model) })) { $Model = $null }
      }
      if ($Model) { $chosenBy = "Atlara" }
    } catch { }
  }
  if (-not $Model) {
    # An Atlara version that does not publish a coding model yet: the smallest installed model
    # that can use tools (the agent cannot work without them; small keeps it usable on a laptop).
    $chosenBy = "the launcher"
    try {
      $tags = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 3
      $Model = @($tags.models | Where-Object { $_.capabilities -contains "tools" } | Sort-Object size |
        ForEach-Object { $_.name }) | Select-Object -First 1
    } catch { }
  }
  if (-not $Model) {
    Stop-Launcher "No local model that can use tools is installed. Download one in the Atlara app, or pass -Model <name>."
  }
}
Write-Host "Model: $Model, chosen by $chosenBy ($baseURL)"

# --- Run ----------------------------------------------------------------------------------------
$env:OPENCODE_CONFIG = Join-Path $here "opencode.local.json"
# The model and address for this run, merged over the profile.
$env:OPENCODE_CONFIG_CONTENT = @{
  provider = @{ atlara = @{ options = @{ baseURL = $baseURL }; models = @{ $Model = @{ name = $Model; tool_call = $true } } } }
  model    = "atlara/$Model"
  disabled_providers = @("ollama") # the Atlara app's own Ollama: its models would be listed twice
} | ConvertTo-Json -Depth 8 -Compress
$env:OPENCODE_DISABLE_CLAUDE_CODE_SKILLS = "1"   # ~/.claude skills were 57% of the system prompt
$env:OPENCODE_DISABLE_MODELS_FETCH = "1"         # no model list from models.opencode.ai
$env:OPENCODE_DISABLE_AUTOUPDATE = "1"           # no update checks
$env:OPENCODE_DISABLE_FREE_MODELS = "1"          # no OpenCode-hosted free models
# A private server for this run: the shared background service may have been started earlier with
# other settings (another model, or no offline switches) and would ignore the ones above.
if (-not ($Rest | Where-Object { $_ -like "--server*" -or $_ -like "--standalone*" })) { $Rest = $Rest + @("--standalone") }
try {
  & $exe @Rest
  $code = $LASTEXITCODE
} finally {
  if ($standInProcess) { Stop-Process -Id $standInProcess.Id -Force -ErrorAction SilentlyContinue }
}
exit $code
