param(
  [string]$SshHost = '',
  [string]$RemoteUser = '',
  [string]$RemoteDir = '',
  [string]$ServiceName = '',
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
  if (-not $ServiceName -and $cfg.serviceName) { $ServiceName = [string]$cfg.serviceName }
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
if (-not $RemoteDir) { $RemoteDir = "/home/$RemoteUser/vspvg" }
if (-not $ServiceName) { $ServiceName = 'vspvg.service' }
if ($Port -eq 0) { $Port = 8097 }
if ($TailscaleHttpsPort -eq 0) { $TailscaleHttpsPort = 8443 }

foreach ($pair in @(
  @{ Name = 'SshHost'; Value = $SshHost; Pattern = '^[A-Za-z0-9._@-]+$' },
  @{ Name = 'RemoteUser'; Value = $RemoteUser; Pattern = '^[A-Za-z0-9._-]+$' },
  @{ Name = 'RemoteDir'; Value = $RemoteDir; Pattern = '^/[A-Za-z0-9._/-]+$' },
  @{ Name = 'ServiceName'; Value = $ServiceName; Pattern = '^[A-Za-z0-9._@-]+$' }
)) {
  if ($pair.Value -notmatch $pair.Pattern) {
    throw "Invalid $($pair.Name) value: '$($pair.Value)'."
  }
}

$HasWebhook = [bool]$env:VITE_FEEDBACK_WEBHOOK_URL
if (-not $HasWebhook -and (Test-Path (Join-Path $RootDir '.env.local'))) {
  $HasWebhook = [bool](Select-String -Path (Join-Path $RootDir '.env.local') -Pattern '^\s*VITE_FEEDBACK_WEBHOOK_URL\s*=\s*\S+' -Quiet)
}
if (-not $HasWebhook) {
  Write-Warning 'VITE_FEEDBACK_WEBHOOK_URL is not set; Feedback modal will fall back to GitHub Issues.'
}

Write-Host '[1/5] Building production bundle...'
npm run build
if ($LASTEXITCODE -ne 0) {
  throw 'Production build failed.'
}

Write-Host "[2/5] Preparing staging dir $RemoteDir/dist.new on $SshHost..."
ssh $SshHost "mkdir -p '$RemoteDir/dist.new' && rm -rf '$RemoteDir/dist.new/'*"
if ($LASTEXITCODE -ne 0) {
  throw "Failed to prepare staging directory on $SshHost."
}

Write-Host '[3/5] Uploading dist/ to staging dir and server files...'
scp -r "$RootDir\dist\*" "${SshHost}:${RemoteDir}/dist.new/"
if ($LASTEXITCODE -ne 0) { throw 'Failed to upload dist files (live dist untouched).' }

scp "$RootDir\deploy\server.py" "${SshHost}:${RemoteDir}/server.py.new"
if ($LASTEXITCODE -ne 0) { throw 'Failed to upload server.py (live server.py untouched).' }

$ServiceContent = (Get-Content -Raw "$RootDir\deploy\vspvg.service") `
  -replace '__USER__', $RemoteUser `
  -replace '__WORKDIR__', $RemoteDir `
  -replace '__PORT__', [string]$Port
$TempService = Join-Path $env:TEMP "$ServiceName.rendered"
[System.IO.File]::WriteAllText($TempService, ($ServiceContent -replace "`r`n", "`n"))
try {
  scp $TempService "${SshHost}:${RemoteDir}/${ServiceName}.new"
  if ($LASTEXITCODE -ne 0) { throw 'Failed to upload systemd unit.' }
} finally {
  Remove-Item -Force -ErrorAction SilentlyContinue $TempService
}

Write-Host "[4/5] Atomically swapping dist/, restarting $ServiceName, and exposing Tailscale :$TailscaleHttpsPort..."
$InstallCmd = "set -e; test -f '$RemoteDir/dist.new/index.html'; rm -rf '$RemoteDir/dist.old'; if [ -d '$RemoteDir/dist' ]; then mv '$RemoteDir/dist' '$RemoteDir/dist.old'; fi; mv '$RemoteDir/dist.new' '$RemoteDir/dist'; rm -rf '$RemoteDir/dist.old'; tr -d '\r' < '$RemoteDir/server.py.new' > '$RemoteDir/server.py.tmp' && mv '$RemoteDir/server.py.tmp' '$RemoteDir/server.py' && rm -f '$RemoteDir/server.py.new' && chmod +x '$RemoteDir/server.py' && sudo mv '${RemoteDir}/${ServiceName}.new' '/etc/systemd/system/$ServiceName' && sudo chown root:root '/etc/systemd/system/$ServiceName' && sudo chmod 0644 '/etc/systemd/system/$ServiceName' && sudo systemctl daemon-reload && sudo systemctl enable --now '$ServiceName' && sudo systemctl restart '$ServiceName' && sudo tailscale serve --bg --https=$TailscaleHttpsPort http://127.0.0.1:$Port"
ssh $SshHost $InstallCmd
if ($LASTEXITCODE -ne 0) {
  throw "Failed to activate $ServiceName or Tailscale Serve on :$TailscaleHttpsPort."
}

Write-Host '[5/5] Verifying live health and Tailscale routes...'
$CheckParts = @(
  'set -e',
  "test `"`$(systemctl is-active '$ServiceName')`" = `"active`""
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
