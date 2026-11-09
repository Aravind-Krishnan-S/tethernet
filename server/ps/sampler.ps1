# Long-running sampler: prints one JSON line per tick on stdout.
# Node computes rates (CPU %, bytes/s) from the cumulative counters sent here.
param([int]$IntervalMs = 2000, [int]$SlowEvery = 15, [int]$ParentPid = 0)

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$descCache = @{}
$tick = 0
$slow = $null

. (Join-Path $PSScriptRoot 'gpus.ps1')
# Same counters Task Manager reads. Running Time is cumulative, in 100 ns ticks.
$gpuEngine = $null; $gpuAdapterMem = $null; $gpuProcMem = $null
try {
  $gpuEngine = New-Object System.Diagnostics.PerformanceCounterCategory 'GPU Engine'
  $gpuAdapterMem = New-Object System.Diagnostics.PerformanceCounterCategory 'GPU Adapter Memory'
  $gpuProcMem = New-Object System.Diagnostics.PerformanceCounterCategory 'GPU Process Memory'
} catch {}

# Windows power mode, power plan, battery saver and (ASUS) fan mode. All readable without administrator rights.
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class TetherPwr {
  [StructLayout(LayoutKind.Sequential)] public struct S { public byte AC; public byte Flag; public byte Pct; public byte Sys; public int Life; public int Full; }
  [DllImport("kernel32.dll")] public static extern bool GetSystemPowerStatus(out S s);
}
'@

$overlayNames = @{
  '961cc777-2547-4f9d-8174-7d86181b8a7a' = 'Best power efficiency'
  '00000000-0000-0000-0000-000000000000' = 'Balanced'
  '3af9b8d9-7c97-431d-ad78-34a8bfea439f' = 'Better performance'
  'ded574b5-45a0-4f42-8737-46345c09c238' = 'Best performance'
}

function Read-Power {
  $s = New-Object TetherPwr+S
  if (-not [TetherPwr]::GetSystemPowerStatus([ref]$s)) { return $null }
  $ac = $s.AC -eq 1
  $reg = 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\User\PowerSchemes'
  $name = if ($ac) { 'ActiveOverlayAcPowerScheme' } else { 'ActiveOverlayDcPowerScheme' }
  $guid = (Get-ItemProperty $reg -Name $name -ErrorAction SilentlyContinue).$name
  if (-not $guid) { $guid = '00000000-0000-0000-0000-000000000000' } # no overlay set means Balanced
  $planText = (powercfg /getactivescheme 2>$null) -join ' '
  $plan = if ($planText -match '\(([^)]+)\)\s*$') { $Matches[1].Trim() } else { $null }
  # Armoury Crate remembers which mode it uses on mains and on battery.
  $mode = $null
  $atk = Get-ItemProperty 'HKLM:\SOFTWARE\ASUS\Armoury Crate Service\ThrottlePlugin\ROG ATKStatus' -ErrorAction SilentlyContinue
  if ($atk) { $mode = if ($ac) { $atk.ThrottleModeOnAC } else { $atk.ThrottleModeOnDC } }
  @{
    ac = $ac
    saver = ($s.Sys -band 1) -eq 1
    overlay = @{ guid = $guid; name = $(if ($overlayNames.ContainsKey($guid)) { $overlayNames[$guid] } else { $null }) }
    plan = $plan
    asusMode = $mode
  }
}

function Read-Gpu {
  if (-not $gpuEngine) { return $null }
  $eng = @(); $mem = @(); $pmem = @()
  try {
    $rt = $gpuEngine.ReadCategory()['Running Time']
    foreach ($k in $rt.Keys) { $v = $rt[$k].RawValue; if ($v -gt 0) { $eng += ,@($k, $v) } }
    $am = $gpuAdapterMem.ReadCategory()
    $ded = $am['Dedicated Usage']; $sh = $am['Shared Usage']
    foreach ($k in $ded.Keys) { $mem += ,@($k, $ded[$k].RawValue, $sh[$k].RawValue) }
    $pm = $gpuProcMem.ReadCategory()
    $pded = $pm['Dedicated Usage']; $psh = $pm['Shared Usage']
    foreach ($k in $pded.Keys) {
      $d = $pded[$k].RawValue; $s = $psh[$k].RawValue
      if ($d -gt 0 -or $s -gt 0) { $pmem += ,@($k, $d, $s) }
    }
  } catch { return $null }
  @{ t = [DateTime]::UtcNow.Ticks; eng = $eng; mem = $mem; pmem = $pmem }
}

while ($true) {
  $started = [Environment]::TickCount

  $all = [System.Diagnostics.Process]::GetProcesses()

  # Friendly names ("Google Chrome") come from the exe's version info; look up only names not seen yet.
  $unknown = @($all | Where-Object { -not $descCache.ContainsKey($_.ProcessName) })
  if ($unknown.Count -gt 0) {
    $paths = @{}
    foreach ($w in (Get-CimInstance Win32_Process -Property ProcessId, ExecutablePath)) { if ($w.ExecutablePath) { $paths[[int]$w.ProcessId] = $w.ExecutablePath } }
    foreach ($p in $unknown) {
      $d = ''
      $path = $paths[$p.Id]
      if ($path) { try { $d = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($path).FileDescription } catch {} }
      $descCache[$p.ProcessName] = if ($d) { $d.Trim() } else { '' }
    }
  }

  $procs = foreach ($p in $all) {
    $name = $p.ProcessName
    $cpu = 0.0
    try { $cpu = $p.TotalProcessorTime.TotalSeconds } catch {}
    $title = ''
    try { $title = $p.MainWindowTitle } catch {}
    ,@($p.Id, $name, $descCache[$name], [math]::Round($cpu, 3), $p.WorkingSet64, $title)
  }

  # Per adapter, so Node can ignore an adapter's first reading instead of counting its lifetime bytes as one spike.
  # Skip loopback and the Tailscale tunnel: tunneled bytes are already counted on the physical adapter.
  # Built with += so a single adapter stays a list of one [id, rx, tx] instead of being unwrapped.
  $nics = @()
  foreach ($n in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
    if ($n.OperationalStatus -ne 'Up' -or $n.NetworkInterfaceType -eq 'Loopback' -or $n.Description -like '*Tailscale*') { continue }
    $st = $n.GetIPStatistics()
    $nics += ,@($n.Id, $st.BytesReceived, $st.BytesSent)
  }

  $disk = Get-CimInstance Win32_PerfRawData_PerfDisk_PhysicalDisk -Filter "Name='_Total'"

  if ($tick % $SlowEvery -eq 0) {
    $vols = foreach ($v in (Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3')) {
      @{ id = $v.DeviceID; label = $v.VolumeName; size = $v.Size; free = $v.FreeSpace }
    }
    $bat = Get-CimInstance Win32_Battery | Select-Object -First 1
    $adapters = @()
    try { $adapters = @(Get-TetherGpus) } catch {}
    $power = $null
    try { $power = Read-Power } catch {}
    $slow = @{
      volumes = @($vols)
      gpus = $adapters
      power = $power
      battery = if ($bat) { @{ percent = $bat.EstimatedChargeRemaining; status = $bat.BatteryStatus; minutes = $bat.EstimatedRunTime } } else { $null }
    }
  }

  $out = @{
    t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    procs = @($procs)
    nics = $nics
    disk = if ($disk) { @{ read = $disk.DiskReadBytesPersec; write = $disk.DiskWriteBytesPersec } } else { $null }
    gpu = Read-Gpu
    slow = if ($tick % $SlowEvery -eq 0) { $slow } else { $null }
    took = [Environment]::TickCount - $started
  }
  # Stop when Tether is gone (killed, crashed): a closed pipe or a missing parent ends the loop.
  try {
    [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 4))
    [Console]::Out.Flush()
  } catch { exit 0 }
  if ($ParentPid -and -not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) { exit 0 }
  $tick++

  $wait = $IntervalMs - ([Environment]::TickCount - $started)
  if ($wait -gt 50) { Start-Sleep -Milliseconds $wait }
}
