# Run from an x64 Visual Studio developer PowerShell with the Windows SDK installed.
[CmdletBinding()]
param([switch]$RuneAccessibilityWorkaround)

$ErrorActionPreference = 'Stop'
if (-not $env:VCToolsInstallDir -or $env:VSCMD_ARG_TGT_ARCH -ne 'x64') {
    throw 'Open an x64 Visual Studio developer shell and run this script again.'
}
$include = Join-Path $env:VCToolsInstallDir 'include'
$lib = Join-Path $env:VCToolsInstallDir 'lib/x64'
if (!(Test-Path "$include/vcruntime.h") -or !(Test-Path "$lib/libcmt.lib")) {
    throw 'Install the Visual Studio x64 C++ toolchain.'
}

# The standalone Ghostty translator discovers MSVC independently of ZIG_LIBC.
$previous = $env:VS140COMNTOOLS
$legacy = Join-Path ([IO.Path]::GetTempPath()) ("opencode-zig-vs-" + [guid]::NewGuid().ToString("N"))
Push-Location (Join-Path $PSScriptRoot '..')
try {
    New-Item -ItemType Directory -Force -Path "$legacy/VC/lib", "$legacy/Common7/Tools" | Out-Null
    New-Item -ItemType Junction -Path "$legacy/VC/lib/amd64" -Target $lib | Out-Null
    New-Item -ItemType Junction -Path "$legacy/VC/include" -Target $include | Out-Null
    $env:VS140COMNTOOLS = "$legacy\Common7\Tools"
    $options = @('build', '--locked', '-p', 'opencode-desktop')
    if ($RuneAccessibilityWorkaround) {
        $options += @('--config', 'profile.dev.package.rune-runtime-a11y.debug-assertions=false')
    }
    cargo @options
    if ($LASTEXITCODE -ne 0) { throw "Desktop build failed ($LASTEXITCODE)" }
} finally {
    $env:VS140COMNTOOLS = $previous
    Pop-Location
    # Delete junctions and empty directories only. Never recurse into MSVC.
    foreach ($item in 'VC/lib/amd64','VC/include','VC/lib','VC','Common7/Tools','Common7','') {
        $path = Join-Path $legacy $item
        if ([IO.Directory]::Exists($path)) { [IO.Directory]::Delete($path, $false) }
    }
}
