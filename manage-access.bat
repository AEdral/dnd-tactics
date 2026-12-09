<# : Behold access manager
@echo off
set "BEHOLD_DIR=%~dp0"
title Behold - access to your server
powershell -NoProfile -ExecutionPolicy Bypass -Command "iex (Get-Content -LiteralPath '%~f0' -Raw)"
pause
exit /b
#>
# Lists the DMs you allowed on your Cloudflare server and takes access back (docs/online.md).
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$cfg = Join-Path $env:APPDATA 'Behold\access-server.txt'
$def = ''
try { $def = ((Get-Content (Join-Path $env:BEHOLD_DIR 'servers.json') -Raw | ConvertFrom-Json).servers | Select-Object -First 1).url } catch { }
if (Test-Path $cfg) { $saved = (Get-Content $cfg -Raw).Trim(); if ($saved) { $def = $saved } }

Write-Host ''
Write-Host 'Behold - access to your online server' -ForegroundColor Yellow
Write-Host ''
$srv = if ($def) { Read-Host "Server address (Enter = $def)" } else { Read-Host 'Server address (https://...)' }
if (-not $srv) { $srv = $def }
if (-not $srv) { Write-Host 'No server address given.' -ForegroundColor Red; return }
$srv = $srv.Trim().TrimEnd('/')
$sec = Read-Host 'ADMIN_KEY (the secret on Cloudflare, not shown)' -AsSecureString
$adminKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
if (-not $adminKey) { Write-Host 'No ADMIN_KEY given.' -ForegroundColor Red; return }
$h = @{ 'x-admin-key' = $adminKey }

function Get-Access {
	try { return Invoke-RestMethod -Uri "$srv/api/access/list" -Headers $h }
	catch {
		$code = 0; if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
		if ($code -eq 403) { Write-Host 'Wrong ADMIN_KEY (or the server has none set).' -ForegroundColor Red }
		elseif ($code -eq 404) { Write-Host 'This server has no access requests: is it updated (v0.26+)?' -ForegroundColor Red }
		else { Write-Host "Cannot reach $srv : $($_.Exception.Message)" -ForegroundColor Red }
		return $null
	}
}

function When($ms) { if ($ms) { [DateTimeOffset]::FromUnixTimeMilliseconds([int64]$ms).LocalDateTime.ToString('yyyy-MM-dd HH:mm') } else { '' } }

$first = $true
while ($true) {
	$d = Get-Access
	if (-not $d) { return }
	if ($first) { New-Item -ItemType Directory -Force (Split-Path $cfg) | Out-Null; Set-Content $cfg $srv; $first = $false }
	$list = @()
	if ($d.keys) { $list = @($d.keys.PSObject.Properties | ForEach-Object { [pscustomobject]@{ Key = $_.Name; Name = $_.Value.name; Contact = $_.Value.contact; At = $_.Value.at } } | Sort-Object At) }
	$pending = @($d.requests | Where-Object { $_ -and $_.status -eq 'pending' })

	Write-Host ''
	Write-Host "Allowed DMs on $srv" -ForegroundColor Yellow
	if ($list.Count -eq 0) { Write-Host '  nobody' }
	for ($i = 0; $i -lt $list.Count; $i++) {
		$k = $list[$i]
		Write-Host ('  {0,2}. {1,-24} {2,-32} since {3}' -f ($i + 1), $k.Name, $k.Contact, (When $k.At))
	}
	if ($pending.Count) {
		Write-Host ''
		Write-Host 'Waiting for your answer (use the links in the e-mail):' -ForegroundColor DarkGray
		foreach ($p in $pending) { Write-Host ('      {0,-24} {1,-32} {2}' -f $p.name, $p.contact, (When $p.at)) -ForegroundColor DarkGray }
	}
	Write-Host ''
	$c = Read-Host 'Number to revoke, R to refresh, Enter to quit'
	if (-not $c) { return }
	if ($c -match '^[rR]$') { continue }
	$n = 0
	if (-not [int]::TryParse($c, [ref]$n) -or $n -lt 1 -or $n -gt $list.Count) { Write-Host 'Not a number in the list.' -ForegroundColor Red; continue }
	$k = $list[$n - 1]
	$ok = Read-Host "Revoke access for $($k.Name) ($($k.Contact))? Y/N"
	if ($ok -notmatch '^[yYsS]') { Write-Host 'Nothing changed.'; continue }
	try {
		Invoke-RestMethod -Method Post -Uri "$srv/api/access/revoke" -Headers $h -ContentType 'application/json' -Body (@{ key = $k.Key } | ConvertTo-Json) | Out-Null
		Write-Host "Done: $($k.Name) can no longer open games on your server. Games already open go on until they end." -ForegroundColor Green
	} catch { Write-Host "Revoke failed: $($_.Exception.Message)" -ForegroundColor Red }
}
