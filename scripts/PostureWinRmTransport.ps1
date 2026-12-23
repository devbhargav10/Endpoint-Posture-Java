<#
.SYNOPSIS
    Shared WinRM HTTPS (TCP 5986) transport helpers for Endpoint Posture agents.

.DESCRIPTION
    Centralizes remote CIM and PowerShell Remoting session creation so all agents
    Enforces HTTPS on TCP 5986 with platform certificate chain and hostname
    validation. HTTP and DCOM are not supported by these helpers. A legacy
    EP_WINRM_USE_SSL value is accepted only when it is explicitly "true";
    false or any other value fails closed.
#>

function Assert-PostureWinRmConfiguration {
    $envVal = $env:EP_WINRM_USE_SSL
    if (-not [string]::IsNullOrWhiteSpace($envVal) -and $envVal.Trim() -ine "true") {
        throw "EP_WINRM_USE_SSL must be unset or 'true'; WinRM requires HTTPS on TCP 5986."
    }
}

function New-PostureCimSession {
    param(
        [Parameter(Mandatory = $true)][string]$ComputerName,
        [Parameter(Mandatory = $true)][pscredential]$Credential,
        [int]$OperationTimeoutSec = 20
    )

    Assert-PostureWinRmConfiguration
    $opt = New-CimSessionOption -UseSsl
    return New-CimSession `
        -ComputerName $ComputerName `
        -Credential $Credential `
        -Port 5986 `
        -OperationTimeoutSec $OperationTimeoutSec `
        -SessionOption $opt `
        -ErrorAction Stop
}

function Invoke-PostureWinRmCommand {
    param(
        [Parameter(Mandatory = $true)][string]$ComputerName,
        [Parameter(Mandatory = $true)][pscredential]$Credential,
        [Parameter(Mandatory = $true)][scriptblock]$ScriptBlock,
        [object[]]$ArgumentList = @(),
        [int]$OpenTimeoutSec = 20,
        [int]$OperationTimeoutSec = 70
    )

    Assert-PostureWinRmConfiguration
    $sessionOpt = New-PSSessionOption `
        -OpenTimeout ($OpenTimeoutSec * 1000) `
        -OperationTimeout ($OperationTimeoutSec * 1000)

    return Invoke-Command `
        -ComputerName $ComputerName `
        -Credential $Credential `
        -UseSSL `
        -Port 5986 `
        -SessionOption $sessionOpt `
        -ScriptBlock $ScriptBlock `
        -ArgumentList $ArgumentList `
        -ErrorAction Stop
}
