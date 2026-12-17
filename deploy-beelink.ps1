param(
  [string]$SshHost = '',
  [string]$RemoteUser = '',
  [string]$RemoteDir = '',
  [int]$Port = 0,
  [int]$TailscaleHttpsPort = 0,
  [string]$TailscaleUrl = '',
  [string]$LanUrl = '',
  [string[]]$CohostedServices = @()
)

$ErrorActionPreference = 'Stop'

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RootDir

$LocalConfigPath = Join-Path $RootDir '.deploy.local.json'
if (Test-Path $LocalConfigPath) {
  $cfg = Get-Content -Raw $LocalConfigPath | ConvertFrom-Json
  if (-not $SshHost -and $cfg.sshHost) { $SshHost = [string]$cfg.sshHost }
  if (-not $RemoteUser -and $cfg.remoteUser) { $RemoteUser = [string]$cfg.remoteUser }
  if (-not $RemoteDir -and $cfg.remoteDir) { $RemoteDir = [string]$cfg.remoteDir }
  if ($Port -eq 0 -and $cfg.port) { $Port = [int]$cfg.port }
  if ($TailscaleHttpsPort -eq 0 -and $cfg.tailscaleHttpsPort) { $TailscaleHttpsPort = [int]$cfg.tailscaleHttpsPort }
  if (-not $TailscaleUrl -and $cfg.tailscaleUrl) { $TailscaleUrl = [string]$cfg.tailscaleUrl }
  if (-not $LanUrl -and $cfg.lanUrl) { $LanUrl = [string]$cfg.lanUrl }
  if ($CohostedServices.Count -eq 0 -and $cfg.cohostedServices) {
    $CohostedServices = @($cfg.cohostedServices | ForEach-Object { [string]$_ })
  }
}

if (-not $SshHost -or -not $RemoteUser) {
  throw 'Missing deploy target. Copy deploy/deploy.example.json to .deploy.local.json or pass -SshHost and -RemoteUser.'
}
if (-not $RemoteDir) { $RemoteDir = "/home/$RemoteUser/sandy-bus" }
if ($Port -eq 0) { $Port = 8097 }
if ($TailscaleHttpsPort -eq 0) { $TailscaleHttpsPort = 8443 }

Write-Host '[1/5] Building production bundle...'
npm run build
if ($LASTEXITCODE -ne 0) {
  throw 'Production build failed.'
}

Write-Host "[2/5] Preparing $RemoteDir on $SshHost..."
ssh $SshHost "mkdir -p '$RemoteDir/dist' && rm -rf '$RemoteDir/dist/'*"
if ($LASTEXITCODE -ne 0) {
  throw "Failed to prepare remote directory on $SshHost."
}

Write-Host '[3/5] Uploading dist/ and server files...'
scp -r "$RootDir\dist\*" "${SshHost}:${RemoteDir}/dist/"
if ($LASTEXITCODE -ne 0) { throw 'Failed to upload dist files.' }

scp "$RootDir\deploy\server.py" "${SshHost}:${RemoteDir}/server.py"
if ($LASTEXITCODE -ne 0) { throw 'Failed to upload server.py.' }

$ServiceContent = (Get-Content -Raw "$RootDir\deploy\sandy-bus.service") `
  -replace '__USER__', $RemoteUser `
  -replace '__WORKDIR__', $RemoteDir `
  -replace '__PORT__', [string]$Port
$TempService = Join-Path $env:TEMP 'sandy-bus.service.rendered'
[System.IO.File]::WriteAllText($TempService, ($ServiceContent -replace "`r`n", "`n"))
try {
  scp $TempService "${SshHost}:/tmp/sandy-bus.service"
  if ($LASTEXITCODE -ne 0) { throw 'Failed to upload systemd unit.' }
} finally {
  Remove-Item -Force -ErrorAction SilentlyContinue $TempService
}

Write-Host "[4/5] Installing/restarting sandy-bus.service and exposing Tailscale :$TailscaleHttpsPort..."
$InstallCmd = "tr -d '\r' < '$RemoteDir/server.py' > '$RemoteDir/server.py.tmp' && mv '$RemoteDir/server.py.tmp' '$RemoteDir/server.py' && chmod +x '$RemoteDir/server.py' && sudo mv /tmp/sandy-bus.service /etc/systemd/system/sandy-bus.service && sudo systemctl daemon-reload && sudo systemctl enable --now sandy-bus.service && sudo systemctl restart sandy-bus.service && sudo tailscale serve --bg --https=$TailscaleHttpsPort http://127.0.0.1:$Port"
ssh $SshHost $InstallCmd
if ($LASTEXITCODE -ne 0) {
  throw "Failed to activate sandy-bus.service or Tailscale Serve on :$TailscaleHttpsPort."
}

Write-Host '[5/5] Verifying live health and Tailscale routes...'
$CheckParts = @(
  'set -e',
  'test "$(systemctl is-active sandy-bus.service)" = "active"'
)
foreach ($svc in $CohostedServices) {
  if ($svc) {
    $CheckParts += "test `"`$(systemctl is-active '$svc')`" = `"active`""
  }
}
$CheckParts += "curl -fsS http://127.0.0.1:$Port/health; echo ''"
$CheckParts += "curl -fsS http://127.0.0.1:$Port/manifest.webmanifest >/dev/null"
$CheckParts += 'tailscale serve status'
ssh $SshHost ($CheckParts -join '; ')
if ($LASTEXITCODE -ne 0) {
  throw "Post-deploy verification failed on $SshHost."
}

Write-Host ''
Write-Host 'Deployed cleanly:'
if ($TailscaleUrl) { Write-Host "  Phone (Tailscale HTTPS PWA): $TailscaleUrl" }
if ($LanUrl) { Write-Host "  Local LAN:                   $LanUrl" }
