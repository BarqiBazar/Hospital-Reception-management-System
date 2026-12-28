<#
  Makes the laboratory report QR codes (on receipts and on reports) open from ANY phone, on mobile data too.

  It connects a public https name of yours to this server's REPORT-ONLY listener (127.0.0.1:8180) with a Cloudflare
  Tunnel. Nothing is opened on the router, and only report links (/r/...) are forwarded: every other path answers 404.
  The main HMS port 8100 is NEVER forwarded.

  Run it ONCE on the Server PC, in PowerShell started with "Run as administrator":

    powershell -ExecutionPolicy Bypass -File setup-report-tunnel.ps1 -Hostname reports-thq-khuiratta.sehatsys.com

  You need: a Cloudflare account that manages the DNS of the domain in -Hostname (sehatsys.com in the example).
  The script opens a browser once to sign in to Cloudflare. Afterwards the tunnel runs as a Windows service and starts
  with the computer.

  Then: Settings > Receipt text > "Report link web address" = https://<Hostname>, Save address, Test address.
  Report links printed BEFORE that keep the old address.
#>
param(
  [Parameter(Mandatory = $true)][string]$Hostname,
  [string]$TunnelName = "hms-reports",
  [int]$ReportPort = 8180
)
$ErrorActionPreference = "Stop"

function Step($text) { Write-Host ""; Write-Host "==> $text" -ForegroundColor Cyan }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw "Start PowerShell with 'Run as administrator' and run this script again." }
if ($Hostname -notmatch '^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$') { throw "Give only a name such as reports.your-hospital.example (no https://, no path)." }

Step "Checking that the report listener is running on 127.0.0.1:$ReportPort"
try { $probe = Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 "http://127.0.0.1:$ReportPort/R/$('A' * 52)" } catch { $probe = $_.Exception.Response }
if (-not $probe -or -not $probe.Headers["X-Report-Link-Server"]) { throw "The HMS server is not answering on port $ReportPort. Start the server app first (REPORT_PUBLIC_PORT must not be 0)." }

Step "Installing cloudflared (Cloudflare Tunnel)"
$exe = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
if (-not $exe) {
  winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements --silent
  $exe = @("$env:ProgramFiles\cloudflared\cloudflared.exe", "${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $exe) { throw "cloudflared could not be installed. Install it from https://github.com/cloudflare/cloudflared/releases and run this script again." }
& $exe --version

$home_cf = Join-Path $env:USERPROFILE ".cloudflared"
Step "Signing in to Cloudflare (a browser opens: choose the domain of $Hostname)"
if (-not (Test-Path (Join-Path $home_cf "cert.pem"))) { & $exe tunnel login } else { Write-Host "Already signed in." }

Step "Creating the tunnel '$TunnelName'"
$list = & $exe tunnel list --output json | ConvertFrom-Json
$tunnel = $list | Where-Object { $_.name -eq $TunnelName } | Select-Object -First 1
if (-not $tunnel) { & $exe tunnel create $TunnelName | Out-Host; $tunnel = (& $exe tunnel list --output json | ConvertFrom-Json) | Where-Object { $_.name -eq $TunnelName } | Select-Object -First 1 }
$id = $tunnel.id
$creds = Join-Path $home_cf "$id.json"
if (-not (Test-Path $creds)) { throw "The tunnel exists but its key file $creds is not on this computer. Delete the tunnel '$TunnelName' in Cloudflare (or pick another -TunnelName) and run again." }

Step "Pointing $Hostname at the tunnel"
& $exe tunnel route dns --overwrite-dns $TunnelName $Hostname

Step "Writing the tunnel settings (report links only)"
$dir = Join-Path $env:ProgramData "cloudflared"
New-Item -ItemType Directory -Force $dir | Out-Null
Copy-Item $creds (Join-Path $dir "$id.json") -Force
$config = Join-Path $dir "config.yml"
@"
# Written by setup-report-tunnel.ps1. Only laboratory report links reach the HMS server; never port 8100.
tunnel: $id
credentials-file: $(Join-Path $dir "$id.json")
ingress:
  - hostname: $Hostname
    path: ^/[rR]/
    service: http://127.0.0.1:$ReportPort
  - service: http_status:404
"@ | Set-Content -Encoding ascii $config
& $exe tunnel ingress validate --config $config

Step "Running the tunnel as a Windows service"
if (-not (Get-Service cloudflared -ErrorAction SilentlyContinue)) { & $exe service install }
Set-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Services\cloudflared" -Name ImagePath -Value "`"$exe`" --config `"$config`" tunnel run"
Restart-Service cloudflared
Start-Sleep -Seconds 8

Step "Testing https://$Hostname from the internet side"
try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 20 "https://$Hostname/R/$('A' * 52)" } catch { $r = $_.Exception.Response }
if ($r -and $r.Headers["X-Report-Link-Server"]) {
  Write-Host "WORKING: https://$Hostname reaches this server." -ForegroundColor Green
  Write-Host "Now: Settings > Receipt text > Report link web address = https://$Hostname > Save address > Test address."
} else {
  Write-Host "Not answering yet. A new DNS name can take a few minutes: open https://$Hostname/R/AAAA in a browser later; 'Link not valid' means it works." -ForegroundColor Yellow
}
