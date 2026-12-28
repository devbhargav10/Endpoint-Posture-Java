#requires -Version 5.1
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$composeFile = Join-Path $repoRoot 'docker-compose.test-model.yml'
$project = 'endpoint-posture-test-model'
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker Desktop is required.' }

Write-Host 'Stopping only the endpoint-posture-test-model Compose project. The database volume is preserved.'
& docker compose -p $project -f $composeFile stop
if ($LASTEXITCODE -ne 0) { throw 'Could not stop the test model. Inspect Docker Compose status.' }
