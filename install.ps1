# Alo installer for Windows. A free tool from Transformaiton.net.
#
# What it does, and nothing else:
#   1. Asks GitHub for the newest release of transformaiton-ai/tnet-alo.
#   2. Downloads its Windows installer (Alo-Setup-<version>-x64.exe), checks it against the release's
#      SHA256SUMS.txt, and runs it. The installer puts Alo in your user folder (no admin rights) and adds a
#      Desktop and Start menu shortcut.
# No account, no tracking: nothing about you or your computer is sent anywhere.
#
#   Install or update:  powershell -ExecutionPolicy Bypass -File install.ps1
#   Remove:             powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall
#   Without git:        irm https://raw.githubusercontent.com/transformaiton-ai/tnet-alo/main/install.ps1 | iex
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = 'transformaiton-ai/tnet-alo'
$Name = 'Alo'
$Help = 'https://www.transformaiton.net/tools/tnet-alo'
$InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\Alo'

if ($Uninstall) {
  $un = Join-Path $InstallDir 'Uninstall Alo.exe'
  if (Test-Path $un) {
    Write-Host "Removing $Name..."
    Start-Process -FilePath $un -Wait
    Write-Host 'Removed. Your lessons and settings stay in %APPDATA%\Alo until you delete that folder.'
  } else {
    Write-Host "$Name is not installed for this user (or remove it from Settings > Apps)."
  }
  return
}

Write-Host "Looking up the newest $Name release..."
try {
  $releases = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases" -Headers @{ 'User-Agent' = 'tnet-installer' }
} catch {
  throw "Could not reach GitHub. Check your internet connection and try again. ($Help)"
}
# Test builds are published as pre-releases: take the newest release of either kind.
$release = $releases | Where-Object { -not $_.draft } | Select-Object -First 1
if (-not $release) { throw "There is no $Name release yet. See $Help" }
$asset = $release.assets | Where-Object { $_.name -match '^Alo-Setup-.*-x64\.exe$' } | Select-Object -First 1
if (-not $asset) { throw "This release has no Windows installer yet. See $Help" }

$tmp = Join-Path $env:TEMP 'transformaiton'
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$setup = Join-Path $tmp $asset.name
Write-Host "Downloading $Name $($release.tag_name)..."
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $setup -UseBasicParsing -Headers @{ 'User-Agent' = 'tnet-installer' }

$sums = $release.assets | Where-Object { $_.name -eq 'SHA256SUMS.txt' } | Select-Object -First 1
if ($sums) {
  $list = (Invoke-WebRequest -Uri $sums.browser_download_url -UseBasicParsing -Headers @{ 'User-Agent' = 'tnet-installer' }).Content
  if ($list -is [byte[]]) { $list = [Text.Encoding]::UTF8.GetString($list) }
  $want = ($list -split "`n" | Where-Object { $_ -match [regex]::Escape($asset.name) } | ForEach-Object { ($_ -split '\s+')[0] }) | Select-Object -First 1
  $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $setup).Hash
  if (-not $want -or $got -ne $want.ToUpperInvariant()) {
    Remove-Item $setup -Force -ErrorAction SilentlyContinue
    throw "The download does not match the release's checksum. Nothing was installed. Try again, or see $Help"
  }
  Write-Host 'Checksum OK.'
}

Write-Host 'Installing (follow the installer window)...'
Start-Process -FilePath $setup -Wait
Remove-Item $setup -Force -ErrorAction SilentlyContinue

Write-Host ''
Write-Host "$Name is installed, with a shortcut on your Desktop and in the Start menu."
Write-Host 'If Windows showed "Windows protected your PC", that is because Alo is new and not yet code-signed (More info, then Run anyway).'
Write-Host 'Open Alo, pick which AI does his thinking, download his voice, and say "Hey Alo".'
Write-Host "Help: $Help"
