#requires -Version 5.1
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$composeFile = Join-Path $repoRoot 'docker-compose.test-model.yml'
$project = 'endpoint-posture-test-model'

function Read-PlainSecret([string]$Prompt) {
    $secure = Read-Host $Prompt -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker Desktop is required. Start Docker Desktop and retry.' }
$composeVersion = & docker compose version --short 2>&1
if ($LASTEXITCODE -ne 0) { throw "Docker Compose is unavailable: $composeVersion" }

$dbPassword = Read-PlainSecret 'Local test database password (reuse the same value while its volume exists)'
$adminPassword = Read-PlainSecret 'Local test admin password (reuse the same value while its volume exists)'
if ([string]::IsNullOrWhiteSpace($dbPassword) -or [string]::IsNullOrWhiteSpace($adminPassword)) { throw 'Passwords must not be blank.' }

function New-RandomSecret {
    $bytes = New-Object byte[] 32
    $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $generator.GetBytes($bytes) } finally { $generator.Dispose() }
    [Convert]::ToBase64String($bytes)
}
$jwtSecret = New-RandomSecret
$postureApiKey = New-RandomSecret
$env:EP_TEST_MODEL_DB_PASSWORD = $dbPassword
$env:SEED_ADMIN_PASSWORD = $adminPassword
$env:JWT_SECRET = $jwtSecret
$env:POSTURE_API_KEY = $postureApiKey
try {
    Write-Host 'Building and starting the isolated simulator stack. The database uses its own Compose project volume.'
    & docker compose -p $project -f $composeFile up -d --build
    if ($LASTEXITCODE -ne 0) { throw 'Compose failed. Inspect Docker Desktop and retry; no reset was attempted.' }
}
finally {
    Remove-Item Env:EP_TEST_MODEL_DB_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:SEED_ADMIN_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:JWT_SECRET -ErrorAction SilentlyContinue
    Remove-Item Env:POSTURE_API_KEY -ErrorAction SilentlyContinue
    $dbPassword = $null
    $adminPassword = $null
    $jwtSecret = $null
    $postureApiKey = $null
}

$deadline = (Get-Date).AddMinutes(3)
$ready = $false
while ((Get-Date) -lt $deadline) {
    try {
        $health = Invoke-RestMethod -Uri 'http://localhost:18090/actuator/health' -TimeoutSec 3
        if ($health.status -eq 'UP') { $ready = $true; break }
    } catch { Start-Sleep -Seconds 2 }
}
if (-not $ready) {
    & docker compose -p $project -f $composeFile logs --tail 80 backend postgres
    throw 'Backend did not become healthy within three minutes. Logs are shown above.'
}

Write-Host 'Backend is healthy. Flyway initializes the isolated simulation database on startup.'
Write-Host 'Frontend: http://localhost:13000'
Write-Host 'Backend health: http://localhost:18090/actuator/health'
Write-Host 'Sign in as admin using the local test admin password you entered.'
Write-Host 'Run .\scripts\test-model\Invoke-TestModelDemo.ps1 to demonstrate ingestion and recovery checks.'
