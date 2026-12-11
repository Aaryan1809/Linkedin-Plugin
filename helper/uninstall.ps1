# Removes the helper registration created by install.ps1 (only from your user account).

$HostName = 'com.aaryan.linkedin_outreach'
$Here     = Split-Path -Parent $MyInvocation.MyCommand.Path

$registryRoots = @(
    'HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts',
    'HKCU:\Software\Google\Chrome\NativeMessagingHosts',
    'HKCU:\Software\Chromium\NativeMessagingHosts',
    'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts'
)
foreach ($root in $registryRoots) {
    $key = "$root\$HostName"
    if (Test-Path $key) {
        Remove-Item -Path $key -Recurse -Force
        Write-Host "Removed: $key"
    }
}
foreach ($f in @('config.json', 'host.bat', "$HostName.json")) {
    $p = Join-Path $Here $f
    if (Test-Path $p) { Remove-Item $p -Force; Write-Host "Deleted: $p" }
}
Write-Host "Helper uninstalled. You can now remove the extension from brave://extensions."
