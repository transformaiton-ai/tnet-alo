# Alo: list the apps in the Start menu (name and AppUserModelID) as JSON.
# Read-only. Nothing leaves this computer.
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$apps = Get-StartApps | Where-Object { $_.Name -and $_.AppID } |
  Sort-Object Name -Unique |
  ForEach-Object { [pscustomobject]@{ name = $_.Name; id = $_.AppID } }
$apps | ConvertTo-Json -Compress -Depth 2
