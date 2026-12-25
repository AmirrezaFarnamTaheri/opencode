# Launch the Windows development build and let Desktop manage its local service.
[CmdletBinding()]
param(
    [switch]$CheckOnly,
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
$repoRoot = Split-Path (Split-Path $desktopRoot -Parent) -Parent
$requiredBun = ((Get-Content -LiteralPath (Join-Path $repoRoot 'package.json') -Raw | ConvertFrom-Json).packageManager -split '@', 2)[1]
$bunCandidates = @(
    (Get-Command bun -CommandType Application -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
    (Join-Path $env:USERPROFILE '.bun/bin/bun.exe')
    (Join-Path $repoRoot 'node_modules/bun/bin/bun.exe')
)
$npmCaches = @($env:npm_config_cache, (Join-Path $env:LOCALAPPDATA 'npm-cache')) |
    Where-Object { $_ } | Select-Object -Unique
foreach ($cache in $npmCaches) {
    $bunCandidates += Get-ChildItem -LiteralPath (Join-Path $cache '_npx') -Directory -ErrorAction SilentlyContinue |
        ForEach-Object { Join-Path $_.FullName 'node_modules/bun/bin/bun.exe' }
}
$bun = $bunCandidates | Where-Object {
    (Test-Path -LiteralPath $_ -PathType Leaf) -and ((& $_ --version) -eq $requiredBun)
} | Select-Object -First 1
if (!$bun) {
    throw "Bun $requiredBun is required. Install that version or put it on PATH."
}
$previousPath = $env:Path
$previousChannel = $env:OPENCODE_DESKTOP_SERVER_CHANNEL
$previousCli = $env:OPENCODE_DESKTOP_CLI_DEV
try {
    $env:Path = "$(Split-Path $bun -Parent);$previousPath"
    # The source CLI registers service-local.json. Desktop otherwise probes service.json.
    $env:OPENCODE_DESKTOP_SERVER_CHANNEL = "local"
    $env:OPENCODE_DESKTOP_CLI_DEV = $cliRoot
    if ($CheckOnly) {
        bun run --cwd $cliRoot --define=OPENCODE_VERSION=process.env.OPENCODE_VERSION src/index.ts --version
        exit $LASTEXITCODE
    }
    & $desktopExe --live --local-server --plugin-hot @DesktopArguments
    exit $LASTEXITCODE
} finally {
    $env:OPENCODE_DESKTOP_CLI_DEV = $previousCli
    $env:OPENCODE_DESKTOP_SERVER_CHANNEL = $previousChannel
    $env:Path = $previousPath
}
