$ErrorActionPreference = "Stop"
$scriptRoot = $PSScriptRoot
. (Join-Path $scriptRoot "PostureWinRmTransport.ps1")
. (Join-Path $scriptRoot "PostureCredentialStore.ps1")

function Assert-True {
    param([bool]$Condition, [string]$Message)
    if (-not $Condition) { throw $Message }
}

$script:capturedCim = $null
$script:capturedCommand = $null
function New-CimSessionOption {
    param([switch]$UseSsl)
    return [pscustomobject]@{ UseSsl = [bool]$UseSsl }
}
function New-CimSession {
    param($ComputerName, $Credential, $Port, $OperationTimeoutSec, $SessionOption, $ErrorAction)
    $script:capturedCim = [pscustomobject]@{
        ComputerName = $ComputerName
        Port = $Port
        SessionOption = $SessionOption
    }
    return "mock-cim-session"
}
function New-PSSessionOption {
    param($OpenTimeout, $OperationTimeout)
    return [pscustomobject]@{ OpenTimeout = $OpenTimeout; OperationTimeout = $OperationTimeout }
}
function Invoke-Command {
    param($ComputerName, $Credential, [switch]$UseSSL, $Port, $SessionOption,
        $ScriptBlock, $ArgumentList, $ErrorAction)
    $script:capturedCommand = [pscustomobject]@{
        ComputerName = $ComputerName
        UseSSL = [bool]$UseSSL
        Port = $Port
    }
    return "mock-command-result"
}

$secret = ConvertTo-SecureString "offline-test-only" -AsPlainText -Force
$credential = [System.Management.Automation.PSCredential]::new("offline-test-user", $secret)
$previousSsl = $env:EP_WINRM_USE_SSL
try {
    Remove-Item Env:EP_WINRM_USE_SSL -ErrorAction SilentlyContinue
    $null = New-PostureCimSession -ComputerName "host.posture-test" -Credential $credential
    Assert-True ($script:capturedCim.Port -eq 5986) "CIM transport did not select TCP 5986."
    Assert-True ($script:capturedCim.SessionOption.UseSsl) "CIM transport did not enable TLS."

    $null = Invoke-PostureWinRmCommand -ComputerName "host.posture-test" -Credential $credential -ScriptBlock {}
    Assert-True ($script:capturedCommand.UseSSL -and $script:capturedCommand.Port -eq 5986) `
        "PowerShell remoting did not require HTTPS on TCP 5986."

    $priorCall = $script:capturedCim
    $env:EP_WINRM_USE_SSL = "false"
    $failedClosed = $false
    try { $null = New-PostureCimSession -ComputerName "host.posture-test" -Credential $credential }
    catch { $failedClosed = $true }
    Assert-True $failedClosed "The legacy HTTP opt-out was not rejected."
    Assert-True ($script:capturedCim -eq $priorCall) "Invalid transport configuration reached the transport command."
} finally {
    if ($null -eq $previousSsl) { Remove-Item Env:EP_WINRM_USE_SSL -ErrorAction SilentlyContinue }
    else { $env:EP_WINRM_USE_SSL = $previousSsl }
}

$tempDirectory = Join-Path ([System.IO.Path]::GetTempPath()) ("posture-acl-test-" + [Guid]::NewGuid().ToString("N"))
[void](New-Item -ItemType Directory -Path $tempDirectory)
try {
    $aclOnlyPath = Join-Path $tempDirectory "acl-only.tmp"
    [void][System.IO.File]::WriteAllText($aclOnlyPath, "")
    Set-PostureCredentialFileAcl -LiteralPath $aclOnlyPath
    $verifiedAcl = Get-Acl -LiteralPath $aclOnlyPath
    Assert-True $verifiedAcl.AreAccessRulesProtected "Credential ACL inheritance was not disabled."
    $rules = @($verifiedAcl.Access)
    Assert-True ($rules.Count -eq 2) "Credential ACL must contain exactly two rules."
    $expectedSids = @(
        [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value,
        ([System.Security.Principal.SecurityIdentifier]::new(
            [System.Security.Principal.WellKnownSidType]::LocalSystemSid, $null)).Value
    ) | Sort-Object
    $actualSids = @()
    foreach ($rule in $rules) {
        $sid = $rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value
        $actualSids += $sid
        Assert-True (-not $rule.IsInherited) "Credential ACL contains inherited access."
        Assert-True ($rule.AccessControlType -eq [System.Security.AccessControl.AccessControlType]::Allow) `
            "Credential ACL contains a non-allow rule."
        Assert-True ($rule.FileSystemRights -eq [System.Security.AccessControl.FileSystemRights]::FullControl) `
            "Credential ACL principal does not have the intended full-control rule."
    }
    Assert-True (($actualSids | Sort-Object) -join ',' -eq ($expectedSids -join ',')) `
        "Credential ACL does not grant only the current user and SYSTEM."

    $transportSource = Get-Content -LiteralPath (Join-Path $scriptRoot "PostureWinRmTransport.ps1") -Raw
    Assert-True ($transportSource -match '(?s)New-CimSessionOption\s+-UseSsl.*?-Port\s+5986') `
        "CIM helper must use TLS and TCP 5986."
    Assert-True ($transportSource -match '(?s)Invoke-Command\s+.*?-UseSSL\s+.*?-Port\s+5986') `
        "PowerShell remoting helper must use TLS and TCP 5986."
    Assert-True ($transportSource -notmatch 'SkipCACheck|SkipCNCheck|SkipRevocationCheck') `
        "Certificate validation bypass is not allowed."
    foreach ($agentName in @("posture_agent.ps1", "hardware_health_agent.ps1", "diagnostic_agent.ps1", "security_indicator_agent.ps1")) {
        $agentSource = Get-Content -LiteralPath (Join-Path $scriptRoot $agentName) -Raw
        Assert-True ($agentSource -match '(?s)\[string\]\$CommonCredPath\s*=') `
            "$agentName does not accept the worker's protected credential file path."
        Assert-True ($agentSource -match 'PostureWinRmTransport\.ps1') "$agentName does not load centralized WinRM transport."
        Assert-True ($agentSource -notmatch '(?m)^\s*Invoke-Command\s*`?\s*$') "$agentName has a direct remoting path."
        Assert-True ($agentSource -notmatch '(?i)DCOM\s+first|fallback\s+to\s+CIM/DCOM|Port\s+5985') `
            "$agentName contains an insecure transport path."
    }
    $postureSource = Get-Content -LiteralPath (Join-Path $scriptRoot "posture_agent.ps1") -Raw
    Assert-True (-not $postureSource.Contains('ERROR querying $ComputerName after connecting:')) `
        "Posture query failures must not log raw endpoint exception details."
    Assert-True (-not $postureSource.Contains('Write-WorkerOutputEnvelope "POSTURE_CHECK" "FAILED" $null @($_.Exception.Message)')) `
        "Posture query failure envelopes must not expose raw endpoint exception details."
    Assert-True (-not $postureSource.Contains('Connected, but the posture query itself failed: $($_.Exception.Message)')) `
        "Posture query reports must not expose raw endpoint exception details."

    $credentialPath = Join-Path $tempDirectory "credential.xml"
    $dpapiProfileUnavailable = $false
    try {
        Save-PostureCredentialFile -Credential $credential -Path $credentialPath
    } catch {
        if ($_.Exception.Message -match "CryptographicException") { $dpapiProfileUnavailable = $true }
        else { throw }
    }
    if (-not $dpapiProfileUnavailable) {
        $restored = Import-Clixml -LiteralPath $credentialPath
        Assert-True ($restored.UserName -eq $credential.UserName) "DPAPI credential round-trip changed the identity."
        Assert-True ($restored.GetNetworkCredential().Password -eq "offline-test-only") `
            "DPAPI credential round-trip failed."
        $storedAcl = Get-Acl -LiteralPath $credentialPath
        Assert-True $storedAcl.AreAccessRulesProtected "Stored credential ACL inheritance was not disabled."
        $storedRules = @($storedAcl.Access)
        Assert-True ($storedRules.Count -eq 2) "Stored credential ACL must contain exactly two rules."
        $storedSids = @($storedRules | ForEach-Object {
            $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value
        } | Sort-Object)
        Assert-True (($storedSids -join ',') -eq ($expectedSids -join ',')) `
            "Stored credential ACL does not grant only the current user and SYSTEM."
        foreach ($rule in $storedRules) {
            Assert-True (-not $rule.IsInherited -and
                $rule.AccessControlType -eq [System.Security.AccessControl.AccessControlType]::Allow -and
                $rule.FileSystemRights -eq [System.Security.AccessControl.FileSystemRights]::FullControl) `
                "Stored credential ACL contains an unexpected access rule."
        }
        $temporaryPattern = "." + [System.IO.Path]::GetFileName($credentialPath) + ".*.tmp"
        $remainingTemporaryFiles = @(Get-ChildItem -LiteralPath $tempDirectory -Filter $temporaryPattern -Force)
        Assert-True ($remainingTemporaryFiles.Count -eq 0) "Credential initialization left a temporary file."
    }

    $finalPath = Join-Path $tempDirectory "must-not-exist.xml"
    $aclFailure = $false
    try {
        Save-PostureCredentialFile -Credential $credential -Path $finalPath -ApplyAcl {
            param($FilePath, $AclObject)
            throw "injected ACL failure"
        }
    } catch { $aclFailure = $true }
    Assert-True $aclFailure "Credential initialization succeeded when ACL enforcement failed."
    Assert-True (-not (Test-Path -LiteralPath $finalPath)) "A credential file remained after ACL failure."
} finally {
    Remove-Item -LiteralPath $tempDirectory -Recurse -Force -ErrorAction SilentlyContinue
}

$endpointProvisioner = Get-Content -LiteralPath (Join-Path $scriptRoot '../deploy/Initialize-EndpointPostureCredential.ps1') -Raw
Assert-True ($endpointProvisioner.Contains('Get-Credential') -and $endpointProvisioner.Contains('Export-Clixml')) `
    'Endpoint credential provisioning must use an interactive secure prompt and DPAPI-backed Export-Clixml.'
Assert-True ($endpointProvisioner.Contains('WindowsIdentity]::GetCurrent()') -and
    $endpointProvisioner.Contains('SetAccessRuleProtection($true, $false)')) `
    'Endpoint credential provisioning must bind to the current worker identity and protected DACL.'
Assert-True (-not ($endpointProvisioner -match '(?im)\$env:[A-Z0-9_]*(PASSWORD|SECRET)[A-Z0-9_]*\s*=')) `
    'Endpoint credential provisioning must not put a password in an environment variable.'

$deploymentSource = Get-Content -LiteralPath (Join-Path $scriptRoot '../deploy/Prepare-PostureWorkerDeployment.ps1') -Raw
Assert-True ($deploymentSource.Contains("'Initialize-EndpointPostureCredential.ps1'") -and
    $deploymentSource.Contains('@($manifest.files).Count -ne $expectedFiles.Count')) `
    'Worker bundle staging must include the endpoint credential provisioner and validate the generated artifact count.'

$workerXml = [xml](Get-Content -LiteralPath (Join-Path $scriptRoot '../deploy/EndpointPostureWorker.xml') -Raw)
$credentialPathNode = $workerXml.SelectSingleNode('/service/env[@name="EP_ENDPOINT_CREDENTIAL_FILE"]')
Assert-True ($null -ne $credentialPathNode -and $credentialPathNode.GetAttribute('value').Contains('CREDENTIAL_FILE')) `
    'Worker service XML must contain an unresolved credential-file path placeholder, never a credential value.'
$executionConfigSource = Get-Content -LiteralPath (Join-Path $scriptRoot '../worker-runtime/src/main/java/com/endpointposture/workerruntime/execution/PowerShellExecutionConfig.java') -Raw
$executorSource = Get-Content -LiteralPath (Join-Path $scriptRoot '../worker-runtime/src/main/java/com/endpointposture/workerruntime/execution/PowerShellExecutor.java') -Raw
Assert-True ($executionConfigSource.Contains('EP_ENDPOINT_CREDENTIAL_FILE') -and
    $executorSource.Contains('command.add("-CommonCredPath")')) `
    'The worker must pass only its configured protected credential path to collectors.'
Assert-True (-not $executorSource.Contains('GetNetworkCredential') -and -not $executorSource.Contains('Password=')) `
    'The worker executor must not read or append a plaintext endpoint password.'

if ($dpapiProfileUnavailable) {
    Write-Output "PASS: HTTPS transport enforcement, no certificate bypass, centralized collectors, exact ACL, DPAPI provisioning boundary and secret-redaction checks. SKIP: DPAPI profile unavailable in this execution context."
} else {
    Write-Output "PASS: HTTPS transport enforcement, no certificate bypass, centralized collectors, exact ACL, DPAPI round-trip, protected endpoint provisioning boundary and secret-redaction checks."
}
