param(
  [int]$Port = 3001,
  [string]$Secret = "",
  [string]$NgrokDomain = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $RepoRoot

$env:PORT = "$Port"
if ($Secret) {
  $env:YT_RELAY_SECRET = $Secret
  Write-Host "Starting Vienna PC YouTube Relay on port $Port (protected by YT_RELAY_SECRET)..." -ForegroundColor Cyan
} else {
  Remove-Item Env:YT_RELAY_SECRET -ErrorAction SilentlyContinue
  Write-Host "Starting Vienna PC YouTube Relay on port $Port..." -ForegroundColor Cyan
}

$relayProc = Start-Process -FilePath "node" -ArgumentList "server/prodServer.mjs" -NoNewWindow -PassThru

function Find-NgrokExe {
  $cmd = Get-Command ngrok -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $candidates = @(
    "$env:LOCALAPPDATA\Microsoft\WinGet\Links\ngrok.exe",
    "$env:LOCALAPPDATA\ngrok\ngrok.exe",
    "C:\Program Files\ngrok\ngrok.exe"
  )
  foreach ($c in $candidates) {
    if (Test-Path $c) { return $c }
  }
  $pkg = Get-ChildItem -Path "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Ngrok.Ngrok*" -Recurse -Filter "ngrok.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($pkg) { return $pkg.FullName }
  return $null
}

function Find-CloudflaredExe {
  $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  foreach ($c in @("C:\Program Files (x86)\cloudflared\cloudflared.exe", "C:\Program Files\cloudflared\cloudflared.exe")) {
    if (Test-Path $c) { return $c }
  }
  return $null
}

try {
  Start-Sleep -Seconds 1
  $ngrokExe = Find-NgrokExe
  $cfExe = Find-CloudflaredExe

  if ($NgrokDomain) {
    if (-not $ngrokExe) {
      throw "ngrok is not installed. Run: winget install Ngrok.Ngrok"
    }
    $cleanDomain = $NgrokDomain.Trim() -replace '^https?://', '' -replace '/.*$', ''
    Write-Host ""
    Write-Host "Opening permanent ngrok Tunnel -> https://$cleanDomain -> http://localhost:$Port" -ForegroundColor Green
    Write-Host "Press Ctrl+C to stop both the tunnel and the PC relay." -ForegroundColor DarkGray
    Write-Host ""
    & $ngrokExe http "--domain=$cleanDomain" $Port
  } elseif ($cfExe) {
    Write-Host ""
    Write-Host "Opening Cloudflare Tunnel -> http://localhost:$Port" -ForegroundColor Green
    Write-Host "Copy the https://*.trycloudflare.com URL below into Render -> Environment -> YT_UPSTREAM_URL" -ForegroundColor Yellow
    Write-Host "Press Ctrl+C to stop both the tunnel and the PC relay." -ForegroundColor DarkGray
    Write-Host ""
    & $cfExe tunnel --url "http://localhost:$Port"
  } elseif ($ngrokExe) {
    Write-Host ""
    Write-Host "Opening ngrok Tunnel -> http://localhost:$Port" -ForegroundColor Green
    Write-Host "Copy the https://*.ngrok-free.app URL into Render -> Environment -> YT_UPSTREAM_URL" -ForegroundColor Yellow
    Write-Host ""
    & $ngrokExe http $Port
  } else {
    Write-Host ""
    Write-Host "Vienna PC Relay is running locally at http://localhost:$Port" -ForegroundColor Green
    Write-Host "To expose it to Render with a permanent URL, install ngrok:" -ForegroundColor Yellow
    Write-Host "  winget install Ngrok.Ngrok" -ForegroundColor White
    Write-Host "Or install Cloudflare Tunnel:" -ForegroundColor Yellow
    Write-Host "  winget install Cloudflare.cloudflared" -ForegroundColor White
    Write-Host ""
    Wait-Process -Id $relayProc.Id
  }
} finally {
  if ($relayProc -and -not $relayProc.HasExited) {
    Stop-Process -Id $relayProc.Id -Force -ErrorAction SilentlyContinue
  }
}
