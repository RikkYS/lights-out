# Puts the PC to sleep (not hibernate) and says whether Windows agreed. No admin rights.
# rundll32 powrprof.dll,SetSuspendState can hibernate instead and never reports a
# failure; this asks Windows for "suspend" directly. It returns after the PC wakes up.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
try {
  Add-Type -AssemblyName System.Windows.Forms
  # Suspend = sleep; force = false (programs may object); wake events stay allowed.
  $ok = [System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::Suspend, $false, $false)
  if ($ok) {
    ConvertTo-Json -Compress -InputObject @{ ok = $true }
  } else {
    ConvertTo-Json -Compress -InputObject @{ ok = $false; error = 'Windows did not go to sleep.' }
  }
} catch {
  ConvertTo-Json -Compress -InputObject @{ ok = $false; error = $_.Exception.Message }
}
