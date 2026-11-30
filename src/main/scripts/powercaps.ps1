# Whether this PC can hibernate and sleep, as JSON. Asks Windows' power capabilities
# (GetPwrCapabilities), the same source as "powercfg /a". No admin rights needed, and
# the answer doesn't depend on the Windows language. Changes nothing.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class LoPower {
  [StructLayout(LayoutKind.Sequential)]
  public struct Caps {
    [MarshalAs(UnmanagedType.U1)] public bool PowerButtonPresent, SleepButtonPresent, LidPresent, S1, S2, S3, S4, S5, HiberFilePresent, FullWake, VideoDimPresent, ApmPresent, UpsPresent, ThermalControl, ProcessorThrottle;
    public byte ProcessorMinThrottle, ProcessorMaxThrottle;
    [MarshalAs(UnmanagedType.U1)] public bool FastSystemS4;
    [MarshalAs(UnmanagedType.ByValArray, SizeConst = 3)] public byte[] Spare2;
    [MarshalAs(UnmanagedType.U1)] public bool DiskSpinDown;
    [MarshalAs(UnmanagedType.ByValArray, SizeConst = 8)] public byte[] Spare3;
    [MarshalAs(UnmanagedType.U1)] public bool SystemBatteriesPresent, BatteriesAreShortTerm;
    [MarshalAs(UnmanagedType.ByValArray, SizeConst = 36)] public byte[] Rest;
  }
  [DllImport("powrprof.dll")] public static extern bool GetPwrCapabilities(out Caps caps);
}
'@
$caps = New-Object LoPower+Caps
if (-not [LoPower]::GetPwrCapabilities([ref]$caps)) { throw 'GetPwrCapabilities failed' }
ConvertTo-Json -Compress -InputObject @{ hibernate = [bool]($caps.S4 -and $caps.HiberFilePresent); sleep = [bool]$caps.S3 }
