# CPU and I/O (disk + network) per process as JSON. No admin rights needed.
# Takes two readings one second apart. Does not use Windows performance
# counters, which are broken or disabled on many PCs.
# cpu = percent of one core, io = bytes per second.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class LoProc {
  [StructLayout(LayoutKind.Sequential)]
  private struct IoCounters {
    public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
  }
  [DllImport("kernel32.dll")] private static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] private static extern bool GetProcessIoCounters(IntPtr handle, out IoCounters counters);
  [DllImport("kernel32.dll")] private static extern bool GetProcessTimes(IntPtr handle, out long created, out long exited, out long kernel, out long user);
  // Returns { cpu time in 100 ns units, bytes moved }, or null if not readable.
  public static double[] Read(int pid) {
    IntPtr h = OpenProcess(0x1000, false, pid);
    if (h == IntPtr.Zero) return null;
    try {
      long c, e, k, u;
      IoCounters io;
      if (!GetProcessTimes(h, out c, out e, out k, out u)) return null;
      if (!GetProcessIoCounters(h, out io)) return null;
      return new double[] { k + u, (double)io.ReadBytes + io.WriteBytes + io.OtherBytes };
    } finally { CloseHandle(h); }
  }
}
'@

$first = @{}
$clock = [Diagnostics.Stopwatch]::StartNew()
foreach ($p in [Diagnostics.Process]::GetProcesses()) {
  $r = [LoProc]::Read($p.Id)
  if ($r) { $first[$p.Id] = $r }
}
Start-Sleep -Milliseconds 1000
$seconds = $clock.Elapsed.TotalSeconds
$rows = @(foreach ($p in [Diagnostics.Process]::GetProcesses()) {
  if ($p.Id -eq 0) { continue }
  $r = [LoProc]::Read($p.Id)
  $a = $first[$p.Id]
  if ($r -and $a) {
    @{ name = $p.ProcessName
       cpu = [Math]::Round([Math]::Max(0, $r[0] - $a[0]) / 1e7 / $seconds * 100, 2)
       io = [Math]::Round([Math]::Max(0, $r[1] - $a[1]) / $seconds) }
  } else {
    # Protected, or started during the reading: still listed, so "has it exited?"
    # stays correct, and "When done" treats it as busy.
    @{ name = $p.ProcessName; cpu = 0; io = 0; unreadable = $true }
  }
})
ConvertTo-Json -Compress -InputObject @{ cores = [Environment]::ProcessorCount; rows = $rows }
