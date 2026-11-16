# Reads fan speeds from the ASUS ACPI interface and writes them to %ProgramData%\Tether\fans.json every few seconds.
# Runs elevated (SYSTEM) because Windows only lets administrators use this interface.
#
# By default it only READS (DSTS is "device status"): the fan speeds, the laptop's current performance mode and its CPU
# and GPU temperature sensors (the ones Armoury Crate and G-Helper show).
# If an administrator installed it with -AllowFanMode, it also accepts one kind of request:
# %ProgramData%\Tether\requests\fan-mode.txt containing exactly "silent", "balanced", "turbo", "manual" or
# "learn-manual". Anything else is ignored. It never runs commands, never reads other files, and never sets fan speeds.
#
# "Manual" is the mode the ASUS fan key switches to after Turbo, using the manual profile set up in Armoury Crate. Its
# firmware value differs between models and isn't documented, so it is never guessed: with "learn-manual" the helper
# reads the mode the laptop reports right now (after you pressed the fan key until Manual was selected) and keeps that
# number in %ProgramData%\Tether\manual-mode.txt. "manual" then writes back only that number, which the laptop itself
# reported.
#
# Installed by install-fan-helper.ps1; not meant to be run by hand.
param([int]$EverySeconds = 3)

$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:ProgramData 'Tether'
$out = Join-Path $dir 'fans.json'
$allow = Join-Path $dir 'bin\allow-fan-mode'
$requests = Join-Path $dir 'requests'
$logFile = Join-Path $dir 'helper.log' # what went wrong, for Tethernet to show; readable by everyone, written only by this helper

# One line per problem (the same one is not repeated), kept short. Never throws.
$script:lastLog = ''
function Write-Log([string]$msg) {
  try {
    if ($msg -eq $script:lastLog) { return }
    $script:lastLog = $msg
    if ((Test-Path -LiteralPath $logFile) -and (Get-Item -LiteralPath $logFile).Length -gt 20000) { Remove-Item -LiteralPath $logFile -Force }
    [IO.File]::AppendAllText($logFile, ('{0} {1}' -f (Get-Date -Format 's'), $msg) + [Environment]::NewLine)
  } catch { }
}

# Device ids used by ASUS laptops (same ones Armoury Crate and G-Helper read).
$devices = [ordered]@{ 'CPU fan' = 0x00110013; 'GPU fan' = 0x00110014; 'Middle fan' = 0x00110031 }
$PERF_MODE = 0x00120075 # the firmware's performance (fan) mode; values as G-Helper uses them
$TEMP_CPU = 0x00120094 # the laptop's own temperature sensors, in degrees C (ids as G-Helper uses them)
$TEMP_GPU = 0x00120097
$perfValues = @{ balanced = 0; turbo = 1; silent = 2 }
$manualFile = Join-Path $dir 'manual-mode.txt' # written by this helper only (the folder is not writable by normal users)
$perf = $null # what this helper last set: @{ key; at } or @{ error }

# The laptop's current performance mode (read-only). The status carries 0x10000 when the device exists; the rest is the mode.
function Read-PerfMode($inst) {
  try {
    $r = Invoke-CimMethod -InputObject $inst -MethodName DSTS -Arguments @{ Device_ID = [uint32]$PERF_MODE }
    $v = [uint32]$r.device_status
    if ($v -ne 0xFFFFFFFE) { return [int]($v -band 0xFFFF) }
  } catch { }
  return $null
}
# The learned Manual value, or $null. Only a number the laptop reported itself, and never one of the three known modes.
function Read-ManualValue {
  try {
    if (-not (Test-Path -LiteralPath $manualFile)) { return $null }
    $n = [int](([IO.File]::ReadAllText($manualFile)).Trim())
    if ($n -ge 3 -and $n -le 255) { return $n }
  } catch { }
  return $null
}
function Set-Result($obj) { $obj.at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); $script:perf = $obj }

function Read-AsusFans($inst) {
  foreach ($name in $devices.Keys) {
    try {
      $r = Invoke-CimMethod -InputObject $inst -MethodName DSTS -Arguments @{ Device_ID = [uint32]$devices[$name] }
      $v = [uint32]$r.device_status
      # 0x10000 set = the device exists; the low 16 bits are the speed in units of 100 RPM. 0xFFFFFFFE = not supported.
      if ($v -ne 0xFFFFFFFE -and ($v -band 0x10000)) { @{ name = $name; rpm = [int](($v -band 0xFFFF) * 100); percent = $null } }
    } catch { }
  }
}

# A temperature in degrees C, or $null. Like the fans: 0x10000 set = the sensor exists; implausible values are dropped.
function Read-Temp($inst, $id) {
  try {
    $r = Invoke-CimMethod -InputObject $inst -MethodName DSTS -Arguments @{ Device_ID = [uint32]$id }
    $v = [uint32]$r.device_status
    if ($v -ne 0xFFFFFFFE -and ($v -band 0x10000)) {
      $t = [int]($v -band 0xFFFF)
      if ($t -gt 0 -and $t -lt 125) { return $t }
    }
  } catch { }
  return $null
}

function Test-Reparse($path) { (Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint }

function Invoke-FanRequest($inst) {
  if (-not (Test-Path -LiteralPath $allow)) { return }
  $file = Join-Path $requests 'fan-mode.txt'
  if (-not (Test-Path -LiteralPath $file)) { return }
  # Refuse links: a normal user can write here, so never follow anything that points elsewhere.
  if ((Test-Reparse $requests) -or (Test-Reparse $file) -or (Get-Item -LiteralPath $file -Force).Length -gt 16) {
    $script:perf = @{ error = 'Ignored an invalid request.'; at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
  } else {
    $key = ([IO.File]::ReadAllText($file)).Trim().ToLowerInvariant()
    if ($key -eq 'learn-manual') {
      $now = Read-PerfMode $inst
      if ($null -eq $now) { Set-Result @{ error = 'The laptop didn’t report its current mode.' } }
      elseif ($now -lt 3 -or $now -gt 255) {
        Set-Result @{ error = "The laptop reports a standard mode right now (value $now). Press its fan key until Manual is selected, then try again. If that doesn’t change the value, this model applies Manual through Armoury Crate itself." }
      } else {
        try { [IO.File]::WriteAllText($manualFile, [string]$now); Set-Result @{ key = 'learn-manual'; value = $now } }
        catch { Set-Result @{ error = 'Couldn’t save the Manual mode.' } }
      }
    } elseif ($key -eq 'manual') {
      $value = Read-ManualValue
      if ($null -eq $value) { Set-Result @{ error = 'Manual isn’t set up yet. Press the laptop’s fan key until Manual is selected, then choose Learn Manual.' } }
      else {
        try { [void](Invoke-CimMethod -InputObject $inst -MethodName DEVS -Arguments @{ Device_ID = [uint32]$PERF_MODE; Control_status = [uint32]$value }); Set-Result @{ key = 'manual' } }
        catch { Set-Result @{ error = 'The laptop refused the fan profile change.' } }
      }
    } elseif ($perfValues.ContainsKey($key)) {
      try {
        [void](Invoke-CimMethod -InputObject $inst -MethodName DEVS -Arguments @{ Device_ID = [uint32]$PERF_MODE; Control_status = [uint32]$perfValues[$key] })
        Set-Result @{ key = $key }
      } catch { Set-Result @{ error = 'The laptop refused the fan profile change.' } }
    } else { Set-Result @{ error = 'Ignored an unknown fan profile.' } }
  }
  Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
}

Write-Log "started (PowerShell $($PSVersionTable.PSVersion), user $env:USERNAME)"
try {
  while ($true) {
    try {
      $inst = Get-CimInstance -Namespace root\wmi -ClassName AsusAtkWmi_WMNB
      Invoke-FanRequest $inst
      $fans = @(Read-AsusFans $inst)
      $json = @{ at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); source = 'ASUS helper'; fans = $fans; perfMode = $perf; perfNow = (Read-PerfMode $inst); temps = @{ cpu = (Read-Temp $inst $TEMP_CPU); gpu = (Read-Temp $inst $TEMP_GPU) }; manualValue = (Read-ManualValue); fanControl = (Test-Path -LiteralPath $allow) } | ConvertTo-Json -Depth 4 -Compress
      # Write to a temp name then move, so Tethernet never reads a half-written file. If the move is refused (the file is
      # open for a moment), write it directly rather than leaving old numbers on screen.
      $tmp = "$out.tmp"
      [IO.File]::WriteAllText($tmp, $json)
      try { Move-Item -Force $tmp $out } catch { [IO.File]::WriteAllText($out, $json); Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    } catch { Write-Log ("loop error: " + $_.Exception.Message) }
    Start-Sleep -Seconds $EverySeconds
  }
} finally { Write-Log 'stopped' }
