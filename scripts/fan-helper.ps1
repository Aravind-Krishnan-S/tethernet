# Reads fan speeds from the ASUS ACPI interface and writes them to %ProgramData%\Tether\fans.json every few seconds.
# Runs elevated (SYSTEM) because Windows only lets administrators use this interface.
#
# By default it only READS (DSTS is "device status"). If an administrator installed it with -AllowFanMode, it also
# accepts one kind of request: %ProgramData%\Tether\requests\fan-mode.txt containing exactly "silent", "balanced" or
# "turbo". Anything else is ignored. It never runs commands, never reads other files, and never sets fan speeds.
#
# Installed by install-fan-helper.ps1; not meant to be run by hand.
param([int]$EverySeconds = 3)

$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:ProgramData 'Tether'
$out = Join-Path $dir 'fans.json'
$allow = Join-Path $dir 'bin\allow-fan-mode'
$requests = Join-Path $dir 'requests'

# Device ids used by ASUS laptops (same ones Armoury Crate and G-Helper read).
$devices = [ordered]@{ 'CPU fan' = 0x00110013; 'GPU fan' = 0x00110014; 'Middle fan' = 0x00110031 }
$PERF_MODE = 0x00120075 # the firmware's performance (fan) mode; values as G-Helper uses them
$perfValues = @{ balanced = 0; turbo = 1; silent = 2 }
$perf = $null # what this helper last set: @{ key; at } or @{ error }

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
    if ($perfValues.ContainsKey($key)) {
      try {
        $r = Invoke-CimMethod -InputObject $inst -MethodName DEVS -Arguments @{ Device_ID = [uint32]$PERF_MODE; Control_status = [uint32]$perfValues[$key] }
        $script:perf = @{ key = $key; at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
      } catch { $script:perf = @{ error = 'The laptop refused the fan profile change.'; at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() } }
    } else { $script:perf = @{ error = 'Ignored an unknown fan profile.'; at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() } }
  }
  Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
}

while ($true) {
  try {
    $inst = Get-CimInstance -Namespace root\wmi -ClassName AsusAtkWmi_WMNB
    Invoke-FanRequest $inst
    $fans = @(Read-AsusFans $inst)
    $json = @{ at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); source = 'ASUS helper'; fans = $fans; perfMode = $perf; fanControl = (Test-Path -LiteralPath $allow) } | ConvertTo-Json -Depth 4 -Compress
    # Write to a temp name then move, so Tethernet never reads a half-written file.
    $tmp = "$out.tmp"; [IO.File]::WriteAllText($tmp, $json); Move-Item -Force $tmp $out
  } catch { }
  Start-Sleep -Seconds $EverySeconds
}
