# Alo: Outlook (classic desktop) through its own automation (COM).
# Reads one JSON request on stdin, writes one JSON answer on stdout.
# Never sends anything except op "send", which Alo runs only after you said
# yes to that exact draft. Deleting moves mail to Deleted Items.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$req = [Console]::In.ReadToEnd() | ConvertFrom-Json

function Out-Json($o) { $o | ConvertTo-Json -Compress -Depth 5; exit 0 }
function Fail($m) { @{ ok = $false; error = $m } | ConvertTo-Json -Compress; exit 0 }

try {
  $ol = New-Object -ComObject Outlook.Application
} catch {
  Fail "Outlook (classic) is not installed or cannot start. The new Outlook app has no automation; switch to classic Outlook to use email care."
}
$ns = $ol.GetNamespace("MAPI")
$inbox = $ns.GetDefaultFolder(6)   # olFolderInbox

function Get-Item([string] $id) { $ns.GetItemFromID($id) }

function Get-Folder([string] $name) {
  foreach ($f in $inbox.Folders) { if ($f.Name -eq $name) { return $f } }
  return $inbox.Folders.Add($name)
}

function Get-Unsubscribe($item) {
  try {
    $h = $item.PropertyAccessor.GetProperty("http://schemas.microsoft.com/mapi/proptag/0x007D001F")
    $m = [regex]::Match($h, "(?im)^List-Unsubscribe:\s*(.+(?:\r?\n[ \t].+)*)")
    if ($m.Success) { return ($m.Groups[1].Value -replace "\s+", " ").Trim() }
  } catch {}
  return $null
}

switch ($req.op) {
  "list" {
    $since = [datetime]::Parse($req.since, [Globalization.CultureInfo]::InvariantCulture)
    $max = if ($req.max) { [int]$req.max } else { 25 }
    $items = $inbox.Items
    $items.Sort("[ReceivedTime]", $true)
    $out = @()
    foreach ($it in $items) {
      if ($out.Count -ge $max) { break }
      if ($it.Class -ne 43) { continue }          # olMail only
      if ($it.ReceivedTime -le $since) { break }
      $body = [string]$it.Body
      if ($body.Length -gt 2000) { $body = $body.Substring(0, 2000) }
      $out += [pscustomobject]@{
        id = $it.EntryID; from = $it.SenderEmailAddress; fromName = $it.SenderName
        subject = $it.Subject; received = $it.ReceivedTime.ToString("o"); unread = $it.UnRead
        preview = $body; unsubscribe = (Get-Unsubscribe $it); attachments = $it.Attachments.Count
      }
    }
    Out-Json @{ ok = $true; mails = $out }
  }
  "move" { $it = Get-Item $req.id; $f = Get-Folder $req.folder; [void]$it.Move($f); Out-Json @{ ok = $true } }
  "delete" { $it = Get-Item $req.id; $it.Delete(); Out-Json @{ ok = $true; note = "in Deleted Items" } }
  "markread" { $it = Get-Item $req.id; $it.UnRead = $false; $it.Save(); Out-Json @{ ok = $true } }
  "draft" {
    $it = Get-Item $req.id
    $r = $it.Reply()
    $r.Body = [string]$req.body + "`r`n`r`n" + $r.Body
    $r.Save()
    Out-Json @{ ok = $true; draftId = $r.EntryID; to = $r.To; subject = $r.Subject }
  }
  "send" { $d = Get-Item $req.id; $d.Send(); Out-Json @{ ok = $true } }
  "ping" { Out-Json @{ ok = $true; inbox = $inbox.Name; account = $ns.CurrentUser.Name } }
  default { Fail "unknown op" }
}
