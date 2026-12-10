param(
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^[a-fA-F0-9]{24}$')]
  [string]$ShowId,
  [ValidatePattern('^[A-J][1-9]$')]
  [string]$SeatId = 'A1',
  [ValidateRange(1, 1000)]
  [int]$Count = 100,
  [string]$BaseUrl = 'http://localhost:3000'
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $projectRoot 'server/.env'
$oldKey = $env:CLERK_SECRET_KEY
$oldCount = $env:COUNT
$exitCode = 1

function Get-DotEnvValue([string]$Contents, [string]$Name) {
  $pattern = '(?m)^[ \t]*' + [regex]::Escape($Name) + '[ \t]*=[ \t]*(.*)$'
  $matches = [regex]::Matches($Contents, $pattern)
  if ($matches.Count -eq 0) { return $null }
  $value = $matches[$matches.Count - 1].Groups[1].Value.Trim()
  if ($value.Length -ge 2 -and (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'")))) {
    $value = $value.Substring(1, $value.Length - 2)
  }
  return $value
}

try {
  if (-not (Test-Path -LiteralPath $envPath)) { throw 'server/.env is missing.' }
  $contents = Get-Content -LiteralPath $envPath -Raw
  $key = Get-DotEnvValue $contents 'CLERK_SECRET_KEY'
  $fileNodeEnv = Get-DotEnvValue $contents 'NODE_ENV'
  if ($env:NODE_ENV -eq 'production' -or $fileNodeEnv -eq 'production') {
    throw 'Refusing to run with NODE_ENV=production.'
  }
  if ($key -match '^sk_live') { throw 'Refusing to run with a live Clerk key.' }
  if ($key -notmatch '^sk_test_') { throw 'server/.env must contain a Clerk development secret key.' }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js is not installed.' }
  $k6Command = Get-Command k6 -ErrorAction SilentlyContinue
  $k6Path = if ($k6Command) { $k6Command.Source } else { Join-Path $env:ProgramFiles 'k6\k6.exe' }
  if (-not (Test-Path -LiteralPath $k6Path)) { throw 'k6 is not installed or not on PATH.' }

  $base = $BaseUrl.TrimEnd('/')
  $null = Invoke-RestMethod -Uri "$base/ready" -TimeoutSec 10
  $seats = Invoke-RestMethod -Uri "$base/api/booking/seats/$ShowId" -TimeoutSec 10
  if ($seats.occupiedSeats -contains $SeatId) {
    throw "Seat $SeatId is already occupied. Choose a free seat or another disposable show."
  }

  $resultsDir = Join-Path $projectRoot 'loadtest-results'
  New-Item -ItemType Directory -Path $resultsDir -Force | Out-Null
  $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $logPath = Join-Path $resultsDir "race-$timestamp.txt"

  $env:CLERK_SECRET_KEY = $key
  $env:COUNT = [string]$Count
  Push-Location $projectRoot
  try {
    & node 'scripts/seed-load-test-users.js'
    if ($LASTEXITCODE -ne 0) { throw 'Token generation failed; k6 was not started.' }

    $previousErrorAction = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
      & $k6Path run -e "BASE_URL=$base" -e "SHOW_ID=$ShowId" -e "SEAT_ID=$SeatId" -e "VUS=$Count" 'loadtest/same-seat-race.js' 2>&1 |
        Tee-Object -FilePath $logPath
      $exitCode = $LASTEXITCODE
    } finally {
      $ErrorActionPreference = $previousErrorAction
    }
    Write-Host "Race log: $logPath"
    Write-Host "Race summary: $(Join-Path $resultsDir 'race-summary.json')"
  } finally {
    Pop-Location
  }
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  $exitCode = 1
} finally {
  if ($null -eq $oldKey) { Remove-Item Env:CLERK_SECRET_KEY -ErrorAction SilentlyContinue }
  else { $env:CLERK_SECRET_KEY = $oldKey }
  if ($null -eq $oldCount) { Remove-Item Env:COUNT -ErrorAction SilentlyContinue }
  else { $env:COUNT = $oldCount }
}

exit $exitCode
