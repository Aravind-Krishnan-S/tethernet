# Lets Tethernet show fan speeds on ASUS laptops. Run this once, in a PowerShell opened "as administrator".
#
#   powershell -ExecutionPolicy Bypass -File scripts\install-fan-helper.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\install-fan-helper.ps1 -AllowFanMode   (also let Tethernet switch the fan profile)
#   powershell -ExecutionPolicy Bypass -File scripts\install-fan-helper.ps1 -Remove         (undo)
#
# What it does:
#  - copies fan-helper.ps1 into C:\ProgramData\Tether\bin, writable by administrators ONLY (it runs as SYSTEM, so a
#    normal user must not be able to change it)
#  - registers a startup task "Tether Fan Helper" that runs it as SYSTEM
#  - with -AllowFanMode only: leaves an admin-only marker that lets the helper switch the fan profile (Silent,
#    Performance, Turbo) when Tethernet asks, through a folder normal users may write a one-word request into
# Without -AllowFanMode the helper only reads fan speeds and never changes any fan or power setting.
# The permission is given once: the startup task and the marker stay (also after a restart or an update of Tethernet)
# until you run this again without -AllowFanMode (control off, speeds still shown) or with -Remove (everything gone).
# Tethernet's Live page does all of this for you, with one Windows prompt each time you switch it on or off.
param([switch]$Remove, [switch]$AllowFanMode)

$ErrorActionPreference = 'Stop'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { throw 'Run this from a PowerShell opened as administrator (right-click > Run as administrator).' }

$task = 'Tether Fan Helper'
$base = Join-Path $env:ProgramData 'Tether'
$action = if ($Remove) { 'remove' } elseif ($AllowFanMode) { 'allow' } else { 'revoke' }

# Tethernet reads this file to tell you what happened (this window closes by itself).
function Write-Result([bool]$ok, [string]$message) {
  try {
    New-Item -ItemType Directory -Force $base | Out-Null
    $at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    (@{ at = $at; ok = $ok; action = $action; message = $message } | ConvertTo-Json -Compress) | Set-Content -Path (Join-Path $base 'last-install.txt') -Encoding UTF8
  } catch { }
}
try {
$bin = Join-Path $base 'bin'
$req = Join-Path $base 'requests'
function Stop-Helper { Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*Tether\bin\fan-helper.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force } }

if ($Remove) {
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  Stop-Helper
  Remove-Item -Recurse -Force $bin -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $req -ErrorAction SilentlyContinue
  Remove-Item -Force (Join-Path $base 'fans.json') -ErrorAction SilentlyContinue
  'Removed the fan helper.'
  Write-Result $true 'Removed the fan helper.'
  return
}

$src = Join-Path $PSScriptRoot 'fan-helper.ps1'
if (-not (Test-Path $src)) { throw "fan-helper.ps1 not found next to this script ($src)." }

New-Item -ItemType Directory -Force $bin | Out-Null
Copy-Item -Force $src (Join-Path $bin 'fan-helper.ps1')

# bin: only SYSTEM and Administrators can change it. The folder above it must let normal users READ fans.json.
icacls $bin /inheritance:r /grant:r 'SYSTEM:(OI)(CI)F' 'Administrators:(OI)(CI)F' 'Users:(OI)(CI)RX' | Out-Null
icacls $base /inheritance:r /grant:r 'SYSTEM:(OI)(CI)F' 'Administrators:(OI)(CI)F' 'Users:(OI)(CI)RX' | Out-Null

# Fan profile control: an admin-only marker turns it on; the requests folder is where Tethernet (a normal user) asks.
# Users may add and change files in it but cannot delete or replace the folder itself, and the helper refuses links.
if ($AllowFanMode) {
  New-Item -ItemType Directory -Force $req | Out-Null
  icacls $req /inheritance:r /grant:r 'SYSTEM:(OI)(CI)F' 'Administrators:(OI)(CI)F' 'Users:(RX,WD,AD)' 'Users:(OI)(IO)M' | Out-Null
  Set-Content -Path (Join-Path $bin 'allow-fan-mode') -Value 'Fan profile control allowed by an administrator.'
} else {
  Remove-Item -Force (Join-Path $bin 'allow-fan-mode') -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $req -ErrorAction SilentlyContinue
}

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$bin\fan-helper.ps1`""
$trigger = @(
  (New-ScheduledTaskTrigger -AtStartup),
  # A watchdog: if the helper is ever stopped, the scheduler starts it again within a minute (while a copy runs, this does nothing).
  (New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1) -RepetitionDuration (New-TimeSpan -Days 3650))
)
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 99 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
$desc = if ($AllowFanMode) { 'Reads laptop fan speeds for Tethernet and switches the fan profile when asked.' } else { 'Reads laptop fan speeds for Tethernet (read-only).' }
Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description $desc -Force | Out-Null
# Start exactly one fresh copy. After a copy is killed the scheduler still calls the task "running" for a moment and ignores a
# start request in that time, which left no helper at all when this ran twice in a row. So: stop the task properly, wait until
# it is idle, start it, and check that it really writes a new reading (up to three attempts).
$f = Join-Path $base 'fans.json'
$started = $false
for ($try = 1; $try -le 3 -and -not $started; $try++) {
  Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
  Stop-Helper
  for ($w = 0; $w -lt 20; $w++) { if ((Get-ScheduledTask -TaskName $task).State -ne 'Running') { break }; Start-Sleep -Milliseconds 500 }
  $before = if (Test-Path $f) { (Get-Item $f).LastWriteTimeUtc } else { [datetime]::MinValue }
  Start-ScheduledTask -TaskName $task
  for ($w = 0; $w -lt 24; $w++) { # up to 12 s for a fresh reading
    Start-Sleep -Milliseconds 500
    if ((Test-Path $f) -and (Get-Item $f).LastWriteTimeUtc -gt $before) { $started = $true; break }
  }
}
if (-not $started) { throw 'The fan helper was installed but did not start. Restart the computer once, or open Task Scheduler and run "Tether Fan Helper".' }
if (Test-Path $f) { "Working. Current reading:"; Get-Content $f } else { "Installed, but no reading yet. If it stays empty this laptop may not expose fans through the ASUS interface." }
if ($AllowFanMode) { 'Fan profile control is ON. It stays on (also after a restart) until you turn it off in Tethernet, or run this again without -AllowFanMode.' }
Write-Result $true $(if ($AllowFanMode) { 'Fan profile control is on.' } else { 'Fan profile control is off. Fan speeds are still shown.' })
} catch {
  Write-Result $false $_.Exception.Message
  Write-Host "Couldn't finish: $($_.Exception.Message)" -ForegroundColor Red
  Start-Sleep 10
  exit 1
}
