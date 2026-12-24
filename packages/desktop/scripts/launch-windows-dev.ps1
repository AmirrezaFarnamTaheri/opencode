# Launch the Windows development build and let Desktop manage its local service.
[CmdletBinding()]
param(
    [Parameter(ValueFromRemainingArguments)]
    [string[]]$DesktopArguments
)

$ErrorActionPreference = 'Stop'
$desktopRoot = Split-Path $PSScriptRoot -Parent
$cliRoot = Join-Path (Split-Path $desktopRoot -Parent) 'cli'
$desktopExe = Join-Path $desktopRoot 'target/debug/opencode-desktop.exe'
if (!(Test-Path -LiteralPath $desktopExe -PathType Leaf)) {
    throw 'Build OpenCode Dev first with scripts/build-windows-x64.ps1.'
}
if (!(Get-Command bun -CommandType Application -ErrorAction SilentlyContinue)) {
    throw 'Bun must be on PATH to run the checkout CLI.'
}
$previousCli = $env:OPENCODE_DESKTOP_CLI_DEV
try {
    $env:OPENCODE_DESKTOP_CLI_DEV = $cliRoot
    & $desktopExe --live --local-server --plugin-hot @DesktopArguments
    exit $LASTEXITCODE
} finally {
    $env:OPENCODE_DESKTOP_CLI_DEV = $previousCli
}
