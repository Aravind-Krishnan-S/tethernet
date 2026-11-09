# Lists hardware GPUs through DXGI, with the LUIDs Windows' GPU performance counters use.
# Dot-sourced by sampler.ps1; also runnable on its own for a quick check.

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct TetherAdapterDesc1 {
  [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Description;
  public uint VendorId, DeviceId, SubSysId, Revision;
  public UIntPtr DedicatedVideoMemory, DedicatedSystemMemory, SharedSystemMemory;
  public uint LuidLow; public int LuidHigh;
  public uint Flags;
}

// Vtable order matters; placeholder methods are never called.
[ComImport, Guid("29038f61-3839-4626-91fd-086879011a05"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ITetherAdapter1 {
  void SetPrivateData(); void SetPrivateDataInterface(); void GetPrivateData(); void GetParent();
  void EnumOutputs(); void GetDesc(); void CheckInterfaceSupport();
  [PreserveSig] int GetDesc1(out TetherAdapterDesc1 desc);
}

[ComImport, Guid("770aae78-f26f-4dba-a829-253c83d1b387"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ITetherFactory1 {
  void SetPrivateData(); void SetPrivateDataInterface(); void GetPrivateData(); void GetParent();
  void EnumAdapters(); void MakeWindowAssociation(); void GetWindowAssociation(); void CreateSwapChain(); void CreateSoftwareAdapter();
  [PreserveSig] int EnumAdapters1(uint index, out ITetherAdapter1 adapter);
}

public class TetherGpu {
  public string Name; public string Luid; public uint VendorId; public ulong Dedicated; public ulong Shared;
}

public static class TetherDxgi {
  [DllImport("dxgi.dll")] static extern int CreateDXGIFactory1(ref Guid riid, out ITetherFactory1 factory);

  public static List<TetherGpu> List() {
    var list = new List<TetherGpu>();
    var iid = typeof(ITetherFactory1).GUID;
    ITetherFactory1 f;
    if (CreateDXGIFactory1(ref iid, out f) != 0) return list;
    for (uint i = 0; ; i++) {
      ITetherAdapter1 a;
      if (f.EnumAdapters1(i, out a) != 0) break;
      TetherAdapterDesc1 d;
      if (a.GetDesc1(out d) == 0 && (d.Flags & 2) == 0) { // skip software adapters
        list.Add(new TetherGpu {
          Name = d.Description, VendorId = d.VendorId,
          Luid = string.Format("0x{0:X8}_0x{1:X8}", (uint)d.LuidHigh, d.LuidLow),
          Dedicated = (ulong)d.DedicatedVideoMemory, Shared = (ulong)d.SharedSystemMemory,
        });
      }
      Marshal.ReleaseComObject(a);
    }
    Marshal.ReleaseComObject(f);
    return list;
  }
}
'@

function Get-TetherGpus {
  foreach ($g in [TetherDxgi]::List()) {
    @{ name = $g.Name; luid = $g.Luid; vendor = $g.VendorId; dedicated = $g.Dedicated; shared = $g.Shared }
  }
}

if ($MyInvocation.InvocationName -ne '.') { Get-TetherGpus | ForEach-Object { [pscustomobject]$_ } | Format-Table -AutoSize }
