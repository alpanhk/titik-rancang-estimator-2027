#requires -Version 5.1
<#
  Kolektor baca-saja lingkungan RECOVERY_PLAN.
  Mencatat versi OS, PowerShell, toolchain, dan HEAD repo ke JSON.
  Tidak mengubah apa pun dan tidak menyatakan PASS produk.
#>
param(
  [string]$Root = '',
  [string]$OutFile = ''
)
$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path }
if (-not $OutFile) { throw 'INPUT: -OutFile wajib.' }

function Coba([scriptblock]$Aksi) {
  try {
    $v = & $Aksi 2>$null
    if ($null -eq $v) { return $null }
    return (($v | Select-Object -First 1).ToString().Trim())
  } catch { return $null }
}

$status = @()
try { $status = @(& git -C $Root status --porcelain=v1) } catch { $status = @() }

$data = [ordered]@{
  collectedAt = (Get-Date).ToUniversalTime().ToString('o')
  os          = [ordered]@{
    caption      = [System.Runtime.InteropServices.RuntimeInformation]::OSDescription
    version      = [Environment]::OSVersion.Version.ToString()
    architecture = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()
  }
  powershell  = $PSVersionTable.PSVersion.ToString()
  tools       = [ordered]@{
    node  = (Coba { node --version })
    npm   = (Coba { npm --version })
    git   = (Coba { git --version })
    rustc = (Coba { rustc --version })
    cargo = (Coba { cargo --version })
  }
  repo        = [ordered]@{
    root   = $Root
    head   = (Coba { git -C $Root rev-parse HEAD })
    branch = (Coba { git -C $Root rev-parse --abbrev-ref HEAD })
    dirty  = ($status | Where-Object { $_ } )
  }
  ketersediaan = [ordered]@{
    app_next_node_modules = (Test-Path (Join-Path $Root 'app\next\node_modules'))
    esbuild_lokal         = (Test-Path (Join-Path $Root 'app\next\node_modules\esbuild\lib\main.js'))
    marker_mesin_uji      = (Test-Path 'C:\TR-Installer-Test\TEST-MACHINE.json')
    env_mesin_uji         = ($env:TR_INSTALLER_TEST_MACHINE -eq '1')
  }
  catatan     = 'Inventaris saja. TIDAK ADA PASS PRODUK; uji installer/Windows memerlukan VM terisolasi.'
}

$json = $data | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText($OutFile, $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Output "LINGKUNGAN_JSON $OutFile"
