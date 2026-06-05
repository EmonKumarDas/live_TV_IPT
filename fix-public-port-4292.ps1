$ErrorActionPreference = 'Stop'

$ruleName = 'LiveTV TCP 4292'
$port = 4292

netsh advfirewall firewall delete rule name="$ruleName" | Out-Null
netsh advfirewall firewall add rule name="$ruleName" dir=in action=allow protocol=TCP localport=$port profile=any | Out-Null

Write-Host "Opened Windows Firewall inbound TCP port $port for LiveTV."
Write-Host "Local checks:"
netstat -ano | findstr ":$port"
Write-Host ""
Write-Host "Try from another internet connection:"
Write-Host "http://103.208.180.126:4292/"
Write-Host ""
Read-Host "Press Enter to close"
