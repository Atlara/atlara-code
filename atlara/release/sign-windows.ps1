# Authenticode-signs one file through Azure Artifact Signing, as "Saara Inc".
#
# ATLARA: the same script as the Atlara app's (atlara-installer/scripts/sign-windows.ps1 in atlara-product),
# reused by Atlara Code's release workflow. It is called for the app's own executables after
# `bun run pack` (--dir) and, through electron-builder's sign hook (electron-builder.config.ts), for the
# NSIS installer and uninstaller. Nothing calls it unless the release workflow's signing setup ran.
#
# Required environment (exported by release.yml's "Set up Windows code signing" step):
#   ATLARA_SIGNTOOL       signtool.exe from Microsoft.Windows.SDK.BuildTools
#   ATLARA_SIGN_DLIB      Azure.CodeSigning.Dlib.dll (x64) from Microsoft.ArtifactSigning.Client
#   ATLARA_SIGN_METADATA  metadata.json naming the endpoint, account and certificate profile
#   AZURE_CLIENT_ID / AZURE_TENANT_ID
#                         app registration allowed to sign (GitHub OIDC federated credential for this repo)
param(
  [Parameter(Mandatory = $true)][string]$File
)

$ErrorActionPreference = 'Stop'

foreach ($name in 'ATLARA_SIGNTOOL', 'ATLARA_SIGN_DLIB', 'ATLARA_SIGN_METADATA') {
  if (-not [Environment]::GetEnvironmentVariable($name)) {
    Write-Error "sign-windows.ps1: $name is not set"
    exit 1
  }
}
if (-not (Test-Path -LiteralPath $File)) {
  Write-Error "sign-windows.ps1: file not found: $File"
  exit 1
}

# Sign only formats signtool supports: PE executables/DLLs ("MZ") and MSI installers (OLE compound file,
# D0 CF 11 E0); anything else is skipped rather than failing the release.
$header = New-Object byte[] 4
$stream = [IO.File]::OpenRead((Resolve-Path -LiteralPath $File).ProviderPath)
try { $read = $stream.Read($header, 0, 4) } finally { $stream.Dispose() }
$isPe = $read -ge 2 -and $header[0] -eq 0x4D -and $header[1] -eq 0x5A
$isMsi = $read -ge 4 -and $header[0] -eq 0xD0 -and $header[1] -eq 0xCF -and $header[2] -eq 0x11 -and $header[3] -eq 0xE0
if (-not ($isPe -or $isMsi)) {
  Write-Host "Skipping $File (not a signable Windows file)"
  exit 0
}

# GitHub OIDC tokens live for minutes, while a cold build can take most of an
# hour before packaging gets to signing. Fetch a fresh token for every signature
# instead of one at setup time. Each call writes its own file, so parallel
# sign calls never read a half-written token.
function Update-FederatedToken {
  if (-not $env:ACTIONS_ID_TOKEN_REQUEST_URL -or -not $env:ACTIONS_ID_TOKEN_REQUEST_TOKEN) {
    return
  }
  $uri = "$($env:ACTIONS_ID_TOKEN_REQUEST_URL)&audience=api://AzureADTokenExchange"
  $response = Invoke-RestMethod -Uri $uri -Headers @{ Authorization = "bearer $($env:ACTIONS_ID_TOKEN_REQUEST_TOKEN)" }
  $tokenFile = Join-Path ([IO.Path]::GetTempPath()) ("atlara-oidc-" + [Guid]::NewGuid().ToString('N') + ".jwt")
  [IO.File]::WriteAllText($tokenFile, $response.value)
  $env:AZURE_FEDERATED_TOKEN_FILE = $tokenFile
  return $tokenFile
}

# The timestamp is what keeps the signature valid after Artifact Signing's
# three-day certificate expires, so a timestamp-server hiccup must retry,
# never ship a signature without one.
$attempts = 3
for ($i = 1; $i -le $attempts; $i++) {
  $tokenFile = $null
  try {
    # Inside the retry: a transient GitHub token-endpoint error retries too.
    $tokenFile = Update-FederatedToken
    & $env:ATLARA_SIGNTOOL sign /v /fd SHA256 `
      /tr 'http://timestamp.acs.microsoft.com' /td SHA256 `
      /dlib $env:ATLARA_SIGN_DLIB /dmdf $env:ATLARA_SIGN_METADATA `
      $File
    $code = $LASTEXITCODE
  } catch {
    Write-Warning "sign-windows.ps1: attempt $i failed: $_"
    $code = 1
  } finally {
    if ($tokenFile) { Remove-Item -LiteralPath $tokenFile -Force -ErrorAction SilentlyContinue }
  }
  if ($code -eq 0) { break }
  if ($i -eq $attempts) {
    Write-Error "sign-windows.ps1: signing failed $attempts times for $File (exit $code)"
    exit 1
  }
  Start-Sleep -Seconds (5 * $i)
}

$signature = Get-AuthenticodeSignature -LiteralPath $File
if ($signature.Status -ne 'Valid' -or -not $signature.TimeStamperCertificate) {
  Write-Error "sign-windows.ps1: $File signature is $($signature.Status), timestamped: $([bool]$signature.TimeStamperCertificate)"
  exit 1
}
Write-Host "Signed $File as $($signature.SignerCertificate.Subject)"
exit 0
