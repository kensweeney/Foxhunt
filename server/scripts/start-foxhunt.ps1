# Starts the foxhunt server detached, with HTTP on 8080 and HTTPS on 443.
# Port 443 needs an elevated process, so run this script in an elevated PowerShell,
# or start it with: Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile', '-File', "<path to this script>"
# FOXHUNT_API_KEY and FOXHUNT_ADMIN_API_KEY are read from the User or Machine environment; nothing secret is stored here.
$ErrorActionPreference = 'Stop'

$serverDir = Split-Path -Parent $PSScriptRoot
$certDir = 'C:\Users\kensw\certs\ac3dh'
$logDir = $env:TEMP

$key = [Environment]::GetEnvironmentVariable('FOXHUNT_API_KEY', 'User')
if (-not $key) { $key = [Environment]::GetEnvironmentVariable('FOXHUNT_API_KEY', 'Machine') }
if (-not $key) { throw 'FOXHUNT_API_KEY not found in User or Machine environment' }

$adminKey = [Environment]::GetEnvironmentVariable('FOXHUNT_ADMIN_API_KEY', 'User')
if (-not $adminKey) { $adminKey = [Environment]::GetEnvironmentVariable('FOXHUNT_ADMIN_API_KEY', 'Machine') }
if (-not $adminKey) { throw 'FOXHUNT_ADMIN_API_KEY not found in User or Machine environment' }

$env:FOXHUNT_API_KEY = $key
$env:FOXHUNT_ADMIN_API_KEY = $adminKey

# Optional area of interest (a Maidenhead centre and a radius in km, set both or neither) and retention periods (such as 6h).
foreach ($name in 'FOXHUNT_CENTRE', 'FOXHUNT_RADIUS_KM', 'APRS_DATA_RETENTION', 'FOXHUNT_DATA_RETENTION') {
  $value = [Environment]::GetEnvironmentVariable($name, 'User')
  if (-not $value) { $value = [Environment]::GetEnvironmentVariable($name, 'Machine') }
  if ($value) { Set-Item -Path "env:$name" -Value $value }
}
$env:PORT = '8080'
$env:HTTPS_PORT = '443'
$env:TLS_CERT_PATH = Join-Path $certDir 'ac3dh.ampr.org-chain.pem'
$env:TLS_KEY_PATH = Join-Path $certDir 'ac3dh.ampr.org-key.pem'

# Stop an earlier server so the ports are free. Only processes running src/index.ts are touched.
$owners = Get-NetTCPConnection -State Listen -LocalPort 8080, 8443, 443 -ErrorAction SilentlyContinue |
  Select-Object -ExpandProperty OwningProcess -Unique
foreach ($owner in $owners) {
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$owner"
  if (-not $proc -or $proc.CommandLine -notlike '*src/index.ts*') { continue }
  $root = $owner
  $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($proc.ParentProcessId)"
  if ($parent -and $parent.CommandLine -like '*src/index.ts*') { $root = $parent.ProcessId }
  & taskkill /PID $root /T /F | Out-Null
}
Start-Sleep -Seconds 2

$proc = Start-Process -FilePath 'C:\Program Files\nodejs\node.exe' `
  -ArgumentList 'node_modules\tsx\dist\cli.mjs', 'src/index.ts' `
  -WorkingDirectory $serverDir -WindowStyle Hidden `
  -RedirectStandardOutput (Join-Path $logDir 'foxhunt.out.log') `
  -RedirectStandardError (Join-Path $logDir 'foxhunt.err.log') -PassThru
"started, pid $($proc.Id)"
