<#
  dist-signed.ps1 — build a CODE-SIGNED Windows installer for the HRMS Server app.

  Signing credentials are NEVER stored in the project. This script takes the path to your
  code-signing certificate (.pfx / .p12), prompts for its password securely (hidden input,
  not saved to history), sets the electron-builder env vars for the duration of the build
  only, runs `npm run dist`, then clears them.

  Usage (PowerShell, from the server root):
      .\scripts\dist-signed.ps1 -CertPath "C:\path\to\your-cert.pfx"

  The password prompt appears after you run it. Output installer:
      dist\Hospital Reception Management System Setup <version>.exe
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$CertPath
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $CertPath)) {
  Write-Error "Certificate not found: $CertPath"
  exit 1
}
$certFull = (Resolve-Path -LiteralPath $CertPath).Path
$ext = [System.IO.Path]::GetExtension($certFull).ToLower()
if ($ext -ne ".pfx" -and $ext -ne ".p12") {
  Write-Warning "Expected a .pfx or .p12 certificate; got '$ext'. Continuing anyway."
}

$secure = Read-Host -AsSecureString "Certificate password"
$bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $plain = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
} finally {
  [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

Write-Host "`n  Signing certificate : $certFull"
Write-Host "  Timestamp server    : http://timestamp.digicert.com (RFC-3161, SHA-256)"
Write-Host "  Building signed installer...`n"

try {
  $env:CSC_LINK = $certFull
  $env:CSC_KEY_PASSWORD = $plain
  npm run dist
  $code = $LASTEXITCODE
} finally {
  Remove-Item Env:\CSC_KEY_PASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:\CSC_LINK -ErrorAction SilentlyContinue
  $plain = $null
}

if ($code -eq 0) {
  Write-Host "`n  Done. Signed installer is in the dist\ folder." -ForegroundColor Green
} else {
  Write-Error "electron-builder exited with code $code"
  exit $code
}
