#requires -Version 5.1
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$composeFile = Join-Path $repoRoot 'docker-compose.test-model.yml'
$project = 'endpoint-posture-test-model'
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker Desktop is required.' }

Write-Host 'This removes only the endpoint-posture-test-model Compose project and its synthetic database volume.'
$confirmation = Read-Host 'Type RESET TEST MODEL to continue'
if ($confirmation -cne 'RESET TEST MODEL') { Write-Host 'Reset cancelled.'; exit 1 }
& docker compose -p $project -f $composeFile down --volumes --remove-orphans
if ($LASTEXITCODE -ne 0) { throw 'The test model reset failed. Inspect Docker Compose status.' }
Write-Host 'The isolated simulator database was removed. Run Start-TestModel.ps1 to create a fresh schema and synthetic sessions.'
