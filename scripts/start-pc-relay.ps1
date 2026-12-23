param(
  [int]$Port = 3001,
  [string]$Secret = ""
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

try {
  Start-Sleep -Seconds 1
  if (Get-Command cloudflared -ErrorAction SilentlyContinue) {
    Write-Host ""
    Write-Host "Opening Cloudflare Tunnel -> http://localhost:$Port" -ForegroundColor Green
    Write-Host "Copy the https://*.trycloudflare.com URL below into Render -> Environment -> YT_UPSTREAM_URL" -ForegroundColor Yellow
    Write-Host "Press Ctrl+C to stop both the tunnel and the PC relay." -ForegroundColor DarkGray
    Write-Host ""
    & cloudflared tunnel --url "http://localhost:$Port"
  } elseif (Get-Command ngrok -ErrorAction SilentlyContinue) {
    Write-Host ""
    Write-Host "Opening ngrok Tunnel -> http://localhost:$Port" -ForegroundColor Green
    Write-Host "Copy the https://*.ngrok-free.app URL into Render -> Environment -> YT_UPSTREAM_URL" -ForegroundColor Yellow
    Write-Host ""
    & ngrok http $Port
  } else {
    Write-Host ""
    Write-Host "Vienna PC Relay is running locally at http://localhost:$Port" -ForegroundColor Green
    Write-Host "To expose it to Render with zero port-forwarding, install Cloudflare Tunnel:" -ForegroundColor Yellow
    Write-Host "  winget install Cloudflare.cloudflared" -ForegroundColor White
    Write-Host "Then re-run this script, or run: cloudflared tunnel --url http://localhost:$Port" -ForegroundColor Yellow
    Write-Host ""
    Wait-Process -Id $relayProc.Id
  }
} finally {
  if ($relayProc -and -not $relayProc.HasExited) {
    Stop-Process -Id $relayProc.Id -Force -ErrorAction SilentlyContinue
  }
}
