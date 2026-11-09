# Asks the signed-in Windows user to confirm with Windows Hello (PIN, fingerprint or face).
# Prints one word: Verified, Canceled, DeviceNotPresent, NotConfiguredForUser, DisabledByPolicy,
# DeviceBusy, RetriesExhausted, or Error.
#
# A process with no window can't show the Hello prompt, so this opens a small "Tethernet" window
# and anchors the prompt to it (the documented way for desktop apps).
param([string]$Message = 'Confirm it''s you', [int]$TimeoutSec = 120)

$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime, System.Windows.Forms, System.Drawing
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

[ComImport, Guid("39E050C3-4E74-441A-8DC0-B81104DF949C"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
public interface IUserConsentVerifierInterop {
  [PreserveSig] int RequestVerificationForWindowAsync(IntPtr appWindow, [MarshalAs(UnmanagedType.HString)] string message,
    [In] ref Guid riid, [MarshalAs(UnmanagedType.IInspectable)] out object asyncOperation);
}

public static class TetherHello {
  // The C# cast performs the QueryInterface that a PowerShell cast doesn't.
  public static object Request(object factory, IntPtr hwnd, string message, Guid iid) {
    var interop = (IUserConsentVerifierInterop)factory;
    object op;
    int hr = interop.RequestVerificationForWindowAsync(hwnd, message, ref iid, out op);
    if (hr != 0) Marshal.ThrowExceptionForHR(hr);
    return op;
  }
}
'@

  $verifier = [Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
  $resultType = [Windows.Security.Credentials.UI.UserConsentVerificationResult, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() |
    Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } |
    Select-Object -First 1

  $availTask = $asTask.MakeGenericMethod([Windows.Security.Credentials.UI.UserConsentVerifierAvailability]).Invoke($null, @($verifier::CheckAvailabilityAsync()))
  $availTask.Wait()
  if ([string]$availTask.Result -ne 'Available') { [Console]::Out.WriteLine([string]$availTask.Result); exit 0 }

  $form = New-Object System.Windows.Forms.Form
  $form.Text = 'Tethernet'
  $form.Width = 360; $form.Height = 120
  $form.StartPosition = 'CenterScreen'
  $form.TopMost = $true
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false; $form.MinimizeBox = $false
  $label = New-Object System.Windows.Forms.Label
  $label.Text = 'Tethernet is asking Windows to confirm it''s you, to reset your passcode.'
  $label.Dock = 'Fill'; $label.TextAlign = 'MiddleCenter'
  $form.Controls.Add($label)
  $form.Show()
  $form.Activate()
  [System.Windows.Forms.Application]::DoEvents()

  $factory = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeMarshal]::GetActivationFactory($verifier)
  $iid = ([Windows.Foundation.IAsyncOperation``1].MakeGenericType($resultType)).GUID
  $op = [TetherHello]::Request($factory, $form.Handle, $Message, $iid)

  $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($op))
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while (-not $task.IsCompleted -and (Get-Date) -lt $deadline) {
    [System.Windows.Forms.Application]::DoEvents()
    Start-Sleep -Milliseconds 50
  }
  $form.Close()
  if (-not $task.IsCompleted) { [Console]::Out.WriteLine('Timeout'); exit 0 }
  [Console]::Out.WriteLine([string]$task.Result)
} catch {
  [Console]::Out.WriteLine('Error')
  [Console]::Error.WriteLine($_.Exception.Message)
}
