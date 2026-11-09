# Asks Windows Location Services for a fix. Prints JSON: {status, lat, lon, accuracy}.
param([int]$TimeoutSec = 25)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Device
$w = New-Object System.Device.Location.GeoCoordinateWatcher([System.Device.Location.GeoPositionAccuracy]::High)
$w.Start($true)

$deadline = (Get-Date).AddSeconds($TimeoutSec)
while ((Get-Date) -lt $deadline) {
  if ($w.Permission -eq 'Denied') { break }
  $loc = $w.Position.Location
  if ($w.Status -eq 'Ready' -and -not $loc.IsUnknown) { break }
  Start-Sleep -Milliseconds 500
}

$loc = $w.Position.Location
$out = @{ status = [string]$w.Status; permission = [string]$w.Permission }
if (-not $loc.IsUnknown) {
  $out.lat = $loc.Latitude; $out.lon = $loc.Longitude; $out.accuracy = $loc.HorizontalAccuracy
}
$w.Stop()
[Console]::Out.WriteLine(($out | ConvertTo-Json -Compress))
