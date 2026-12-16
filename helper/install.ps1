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

Write-Step "Checking Claude Code (optional: only needed if you choose the Claude provider)"
$claude = Find-FirstCommand @('claude.exe', 'claude.cmd')
if (-not $claude) {
    $candidates = @(
        (Join-Path $env:USERPROFILE '.local\bin\claude.exe'),
        (Join-Path $env:APPDATA 'npm\claude.cmd')
    )
    foreach ($c in $candidates) { if (Test-Path $c) { $claude = $c; break } }
}
if ($claude) { Write-Host "Found Claude Code at $claude" } else { Write-Host "Claude Code not found. That is fine: use Ollama or a free API key instead." }

Write-Step "Writing helper files"
$hostJs = Join-Path $Here 'host.js'
if (-not (Test-Path $hostJs)) { Fail "host.js is missing next to this script ($hostJs)." }

# config.json: where Claude Code / node are, plus the free model settings. An existing file is
# kept (including your API key); only the paths are refreshed and missing sections are added.
$configPath = Join-Path $Here 'config.json'
$config = [ordered]@{}
if (Test-Path $configPath) {
    try {
        $old = Get-Content $configPath -Raw | ConvertFrom-Json
        foreach ($p in $old.PSObject.Properties) { $config[$p.Name] = $p.Value }
    } catch { Write-Host "Could not read the old config.json, writing a new one." }
}
$config['claudePath'] = $claude
$config['nodePath'] = $node
$config['installedAt'] = (Get-Date).ToString('s')
if (-not $config.Contains('ollama')) {
    $config['ollama'] = [ordered]@{ baseUrl = 'http://127.0.0.1:11434'; model = 'qwen2.5:7b'; numCtx = 8192 }
}
if (-not $config.Contains('openai')) {
    # Free key: Google Gemini (https://aistudio.google.com/apikey). Set it with:  node helper\host.js --set-key YOUR_KEY
    # Groq instead: baseUrl https://api.groq.com/openai/v1 , model llama-3.3-70b-versatile
    $config['openai'] = [ordered]@{ baseUrl = 'https://generativelanguage.googleapis.com/v1beta/openai'; model = 'gemini-2.5-flash'; apiKey = '' }
}
[System.IO.File]::WriteAllText($configPath, ($config | ConvertTo-Json -Depth 6), $Utf8NoBom)

# host.bat: what Brave starts. Uses the full path to node.exe, so PATH does not matter.
$bat = "@echo off`r`n`"$node`" `"%~dp0host.js`" %*`r`n"
[System.IO.File]::WriteAllText((Join-Path $Here 'host.bat'), $bat, (New-Object System.Text.ASCIIEncoding))

# The native messaging manifest. Only this extension ID may start the helper.
$manifestPath = Join-Path $Here "$HostName.json"
$manifest = [ordered]@{
    name            = $HostName
    description     = 'LinkedIn Outreach Assistant helper (talks to Ollama, a free API, or Claude Code)'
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
Write-Host "Free model options (pick one):"
Write-Host "  A) Ollama on this PC: install https://ollama.com, then in CMD run:  ollama pull qwen2.5:7b"
Write-Host "  B) A free Gemini API key:  node `"$hostJs`" --set-key YOUR_KEY   (stored only in $configPath)"
Write-Host "To check that a model answers, run:  `"$node`" `"$hostJs`" --self-test --live --provider ollama   (or openai / claude)"
