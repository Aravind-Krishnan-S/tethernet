# Lists Start menu apps (desktop and Store) and renders their icons as PNGs.
param([string]$IconDir)

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

[ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellItemImageFactory { [PreserveSig] int GetImage(TetherSize size, int flags, out IntPtr phbm); }

[StructLayout(LayoutKind.Sequential)]
public struct TetherSize { public int cx; public int cy; }

public static class TetherIcon {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, [MarshalAs(UnmanagedType.Interface)] out object ppv);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);

  public static bool Save(string parsingName, string outPath, int size) {
    object o;
    SHCreateItemFromParsingName(parsingName, IntPtr.Zero, typeof(IShellItemImageFactory).GUID, out o);
    IntPtr hbm;
    // SIIGBF_BIGGERSIZEOK | SIIGBF_ICONONLY
    if (((IShellItemImageFactory)o).GetImage(new TetherSize { cx = size, cy = size }, 0x1 | 0x4, out hbm) != 0) return false;
    try {
      using (var src = Image.FromHbitmap(hbm)) {
        var rect = new Rectangle(0, 0, src.Width, src.Height);
        var bits = src.LockBits(rect, ImageLockMode.ReadOnly, src.PixelFormat);
        try {
          // FromHbitmap drops alpha; re-reading the same bits as ARGB restores it.
          using (var argb = new Bitmap(bits.Width, bits.Height, bits.Stride, PixelFormat.Format32bppArgb, bits.Scan0))
          using (var copy = new Bitmap(argb)) copy.Save(outPath, ImageFormat.Png);
        } finally { src.UnlockBits(bits); }
      }
      return true;
    } finally { DeleteObject(hbm); }
  }
}
'@

$apps = Get-StartApps | Where-Object { $_.Name -and $_.AppID }
$out = foreach ($a in $apps) {
  $id = [BitConverter]::ToString([System.Security.Cryptography.SHA1]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($a.AppID))).Replace('-', '').Substring(0, 16).ToLower()
  $icon = $null
  if ($IconDir) {
    $file = Join-Path $IconDir "$id.png"
    if ((Test-Path $file) -or [TetherIcon]::Save("shell:AppsFolder\$($a.AppID)", $file, 64)) { $icon = "$id.png" }
  }
  @{ id = $id; name = $a.Name; appId = $a.AppID; icon = $icon }
}
[Console]::Out.WriteLine((ConvertTo-Json @($out) -Compress -Depth 3))
