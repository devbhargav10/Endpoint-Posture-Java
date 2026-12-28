#requires -Version 5.1
[CmdletBinding()]
param([string]$BackendUrl = 'http://localhost:18090', [switch]$SkipRecoveryTests)
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
function Read-PlainSecret([string]$Prompt) {
    $secure = Read-Host $Prompt -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}
function Invoke-AuthorizedApi([string]$Method, [string]$Path, $Body = $null) {
    $parameters = @{ Method = $Method; Uri = "$BackendUrl$Path"; Headers = $headers; TimeoutSec = 15 }
    if ($null -ne $Body) {
        $parameters.ContentType = 'application/json'
        $parameters.Body = $Body | ConvertTo-Json -Depth 8 -Compress
    }
    Invoke-RestMethod @parameters
}
$adminPassword = Read-PlainSecret 'Local simulator admin password'
if ([string]::IsNullOrWhiteSpace($adminPassword)) { throw 'The admin password must not be blank.' }
try {
    $loginBody = @{ username = 'admin'; password = $adminPassword } | ConvertTo-Json -Compress
    $session = Invoke-RestMethod -Method Post -Uri "$BackendUrl/api/v1/auth/login" -ContentType 'application/json' -Body $loginBody -TimeoutSec 15
} finally { $adminPassword = $null }
$headers = @{ Authorization = "Bearer $($session.token)" }

Write-Host 'Waiting for synthetic SIM-* sessions from the simulator profile.'
$deadline = (Get-Date).AddSeconds(90)
$simEndpoint = $null
while ((Get-Date) -lt $deadline) {
    try {
        $page = Invoke-AuthorizedApi GET '/api/v1/endpoints/page?page=0&size=25'
        $simEndpoint = @($page.items | Where-Object { $_.hostname -like 'SIM-*' } | Select-Object -First 1)[0]
        if ($null -ne $simEndpoint) { break }
    } catch { Start-Sleep -Seconds 2; continue }
    Start-Sleep -Seconds 2
}
if ($null -eq $simEndpoint) { throw 'No SIM-* endpoint appeared. Inspect simulator backend logs and system health.' }
Write-Host "Discovery persisted endpoint $($simEndpoint.hostname), $($simEndpoint.macAddress), id $($simEndpoint.id)."

function Start-And-WaitJob([string]$JobType) {
    $created = Invoke-AuthorizedApi POST '/api/v1/jobs' @{ endpointId = $simEndpoint.id; jobType = $JobType; priority = 10 }
    Write-Host "Queued $JobType job $($created.id)."
    $jobDeadline = (Get-Date).AddSeconds(90)
    do {
        Start-Sleep -Seconds 1
        $jobs = Invoke-AuthorizedApi GET '/api/v1/jobs?limit=100'
        $current = @($jobs | Where-Object { $_.id -eq $created.id } | Select-Object -First 1)[0]
        if ($null -eq $current) { throw "Job $($created.id) disappeared from recent history." }
        if ($current.status -eq 'FAILED') { throw "$JobType job $($created.id) failed: $($current.errorMessage)" }
        if ($current.status -eq 'COMPLETE') { return $current }
    } while ((Get-Date) -lt $jobDeadline)
    throw "$JobType job $($created.id) timed out in state $($current.status)."
}

$postureJob = Start-And-WaitJob 'POSTURE_CHECK'
$assessment = Invoke-AuthorizedApi GET "/api/v1/endpoints/$($simEndpoint.id)/posture/latest"
if ($null -eq $assessment -or $assessment.jobId -ne $postureJob.id -or @($assessment.checks).Count -lt 1) {
    throw 'The posture job completed but persisted assessment evidence was not found.'
}
Write-Host "Posture persisted: assessment $($assessment.id), $($assessment.status), checks $(@($assessment.checks).Count)."

$hardwareJob = Start-And-WaitJob 'HARDWARE_CHECK'
$hardware = Invoke-AuthorizedApi GET "/api/v1/endpoints/$($simEndpoint.id)/hardware-health/latest"
if ($null -eq $hardware -or $hardware.jobId -ne $hardwareJob.id -or $hardware.manufacturer -ne 'SimCorp') {
    throw 'The hardware job completed but persisted synthetic hardware evidence was not found.'
}
Write-Host "Hardware persisted: $($hardware.manufacturer) $($hardware.model), score $($hardware.overallScore)."
Write-Host 'Dashboard uses the same persisted evidence at http://localhost:13000.'

if (-not $SkipRecoveryTests) {
    Write-Host 'Testing simulator failure/retry and duplicate protection with disposable PostgreSQL integration tests.'
    $mavenArgs = @(
        "-Dmaven.repo.local=$env:USERPROFILE\.m2\repository",
        '-Duser.timezone=UTC',
        '-Dtest=SimIdentityTest,SimulatedAgentRunnerTest,SimulatedJobResultGuardTest,SimulatedJobResultGuardPostgresTest',
        'test'
    )
    & mvn -f (Join-Path $repoRoot 'backend/pom.xml') @mavenArgs
    if ($LASTEXITCODE -ne 0) { throw 'Simulator failure/retry or duplicate-guard tests failed.' }
    Write-Host 'Testing durable SQLite handoff, restart recovery, retry, duplicate replay, and matching receipts.'
    $mavenArgs = @(
        "-Dmaven.repo.local=$env:USERPROFILE\.m2\repository",
        '-Duser.timezone=UTC',
        '-Dtest=SqliteJobResultHandoffTest,ResultDispatcherTest',
        'test'
    )
    & mvn -f (Join-Path $repoRoot 'worker-runtime/pom.xml') @mavenArgs
    if ($LASTEXITCODE -ne 0) { throw 'SQLite worker outbox acceptance tests failed.' }
}
Write-Host 'Demo complete. Synthetic provenance remains explicit as SIM-* identities and SimCorp hardware.'
