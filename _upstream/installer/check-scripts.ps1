#requires -Version 5.1
# Gerbang sintaks skrip installer. Tidak menjalankan isi skrip.
param([string[]]$Paths)
$ErrorActionPreference = 'Stop'
if (-not $Paths -or $Paths.Count -eq 0) {
  $Paths = @(
    (Join-Path $PSScriptRoot 'build-installer.ps1'),
    (Join-Path $PSScriptRoot 'test-scenarios.ps1'),
    (Join-Path $PSScriptRoot 'check-scripts.ps1')
  )
}
$bad = 0
foreach ($p in $Paths) {
  $tokens = $null
  $errors = $null
  $resolved = (Resolve-Path -LiteralPath $p).Path
  [System.Management.Automation.Language.Parser]::ParseFile($resolved, [ref]$tokens, [ref]$errors) | Out-Null
  $n = @($errors).Count
  Write-Output ("{0}: parse_errors={1}" -f $p, $n)
  foreach ($e in @($errors)) { Write-Output ("  baris {0}: {1}" -f $e.Extent.StartLineNumber, $e.Message) }
  if ($n -gt 0) { $bad = 1 }
}
exit $bad
