# LinkedIn Outreach Assistant - helper installer for Windows.
# Registers helper\host.js as a "native messaging host" so the Brave extension can
# start it. Nothing runs in the background: Brave starts it only when you click Analyze.
# Run it through install.bat (double-click). It only writes to your user account (HKCU).

$ErrorActionPreference = 'Stop'

$HostName    = 'com.aaryan.linkedin_outreach'
$ExtensionId = 'ckchcmpbhicajknjemnkiifjplggkpmo'
$Here        = Split-Path -Parent $MyInvocation.MyCommand.Path
$Utf8NoBom   = New-Object System.Text.UTF8Encoding $false

function Write-Step($text) { Write-Host "" ; Write-Host "==> $text" -ForegroundColor Cyan }
function Fail($text) {
    Write-Host ""
    Write-Host "SETUP FAILED: $text" -ForegroundColor Red
    exit 1
}

function Find-FirstCommand([string[]]$names) {
    foreach ($n in $names) {
        try {
            $found = & where.exe $n 2>$null
            if ($LASTEXITCODE -eq 0 -and $found) {
                foreach ($f in @($found)) { if (Test-Path $f) { return $f } }
            }
        } catch { }
    }
    return $null
}

Write-Step "Checking Node.js"
$node = Find-FirstCommand @('node.exe')
if (-not $node) {
    Fail "Node.js was not found. Install the LTS version from https://nodejs.org (or run: winget install OpenJS.NodeJS.LTS), close this window and run install.bat again."
}
$nodeVersion = (& $node -v).Trim()
$major = [int]($nodeVersion.TrimStart('v').Split('.')[0])
if ($major -lt 18) { Fail "Node.js $nodeVersion is too old. Install Node.js 18 or newer from https://nodejs.org." }
Write-Host "Found Node.js $nodeVersion at $node"

Write-Step "Checking Claude Code"
$claude = Find-FirstCommand @('claude.exe', 'claude.cmd')
if (-not $claude) {
    $candidates = @(
        (Join-Path $env:USERPROFILE '.local\bin\claude.exe'),
        (Join-Path $env:APPDATA 'npm\claude.cmd')
    )
    foreach ($c in $candidates) { if (Test-Path $c) { $claude = $c; break } }
}
if (-not $claude) { Fail "Claude Code was not found. Open CMD and check that 'claude --version' works, then run install.bat again." }
Write-Host "Found Claude Code at $claude"

Write-Step "Writing helper files"
$hostJs = Join-Path $Here 'host.js'
if (-not (Test-Path $hostJs)) { Fail "host.js is missing next to this script ($hostJs)." }

# config.json: tells host.js exactly where Claude Code is.
$config = [ordered]@{ claudePath = $claude; nodePath = $node; installedAt = (Get-Date).ToString('s') }
[System.IO.File]::WriteAllText((Join-Path $Here 'config.json'), ($config | ConvertTo-Json), $Utf8NoBom)

# host.bat: what Brave starts. Uses the full path to node.exe, so PATH does not matter.
$bat = "@echo off`r`n`"$node`" `"%~dp0host.js`" %*`r`n"
[System.IO.File]::WriteAllText((Join-Path $Here 'host.bat'), $bat, (New-Object System.Text.ASCIIEncoding))

# The native messaging manifest. Only this extension ID may start the helper.
$manifestPath = Join-Path $Here "$HostName.json"
$manifest = [ordered]@{
    name            = $HostName
    description     = 'LinkedIn Outreach Assistant helper (runs Claude Code locally)'
    path            = (Join-Path $Here 'host.bat')
    type            = 'stdio'
    allowed_origins = @("chrome-extension://$ExtensionId/")
}
[System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json), $Utf8NoBom)
Write-Host "Manifest: $manifestPath"

Write-Step "Registering the helper with Brave (and Chrome/Edge, harmless if not installed)"
$registryRoots = @(
    'HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts',
    'HKCU:\Software\Google\Chrome\NativeMessagingHosts',
    'HKCU:\Software\Chromium\NativeMessagingHosts',
    'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts'
)
foreach ($root in $registryRoots) {
    $key = "$root\$HostName"
    New-Item -Path $key -Force | Out-Null
    Set-Item -Path $key -Value $manifestPath
    Write-Host "Registered: $key"
}

Write-Step "Testing the helper"
& $node $hostJs --self-test
if ($LASTEXITCODE -ne 0) { Fail "The self-test failed. Read the messages above." }

Write-Host ""
Write-Host "All done. Next steps:" -ForegroundColor Green
Write-Host "  1. Open brave://extensions, turn on Developer mode, click 'Load unpacked' and pick the 'extension' folder."
Write-Host "  2. Check that the extension ID shown there is: $ExtensionId"
Write-Host "  3. Open the extension's Settings page and click 'Test connection'."
Write-Host "  4. Fully restart Brave if the test says the helper is not found."
Write-Host ""
Write-Host "Optional: to check that Claude answers, run:  `"$node`" `"$hostJs`" --self-test --live"
