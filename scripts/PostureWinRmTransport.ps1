<#
.SYNOPSIS
    Shared WinRM HTTPS (TCP 5986) transport helpers for Endpoint Posture agents.

.DESCRIPTION
    Centralizes remote CIM and PowerShell Remoting session creation so all agents
    enforce HTTPS on TCP 5986 with full certificate chain and hostname validation.
    Never sets -SkipCACheck, -SkipCNCheck, or -SkipRevocationCheck, and never
    silently falls back to HTTP (5985) or DCOM when HTTPS is enabled.
#>

function Resolve-PostureUseSsl {
    param([Nullable[bool]]$ExplicitUseSsl)
    if ($null -ne $ExplicitUseSsl) { return [bool]$ExplicitUseSsl }
    $envVal = $env:EP_WINRM_USE_SSL
    if (-not [string]::IsNullOrWhiteSpace($envVal)) {
        return ($envVal.Trim().ToLowerInvariant() -ne "false" -and $envVal.Trim() -ne "0")
    }
    return $true
}

function New-PostureCimSession {
    param(
        [Parameter(Mandatory = $true)][string]$ComputerName,
        [Parameter(Mandatory = $true)][pscredential]$Credential,
        [int]$OperationTimeoutSec = 20,
        [Nullable[bool]]$UseSsl = $null
    )

    $useHttps = Resolve-PostureUseSsl -ExplicitUseSsl $UseSsl
    if ($useHttps) {
        $opt = New-CimSessionOption -UseSsl
        return New-CimSession `
            -ComputerName $ComputerName `
            -Credential $Credential `
            -Port 5986 `
            -OperationTimeoutSec $OperationTimeoutSec `
            -SessionOption $opt `
            -ErrorAction Stop
    }

    # Explicit legacy opt-out (EP_WINRM_USE_SSL=false): WSMan HTTP without silent DCOM fallback
    return New-CimSession `
        -ComputerName $ComputerName `
        -Credential $Credential `
        -OperationTimeoutSec $OperationTimeoutSec `
        -ErrorAction Stop
}

function Invoke-PostureWinRmCommand {
    param(
        [Parameter(Mandatory = $true)][string]$ComputerName,
        [Parameter(Mandatory = $true)][pscredential]$Credential,
        [Parameter(Mandatory = $true)][scriptblock]$ScriptBlock,
        [object[]]$ArgumentList = @(),
        [int]$OpenTimeoutSec = 20,
        [int]$OperationTimeoutSec = 70,
        [Nullable[bool]]$UseSsl = $null
    )

    $useHttps = Resolve-PostureUseSsl -ExplicitUseSsl $UseSsl
    $sessionOpt = New-PSSessionOption `
        -OpenTimeout ($OpenTimeoutSec * 1000) `
        -OperationTimeout ($OperationTimeoutSec * 1000)

    if ($useHttps) {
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

    return Invoke-Command `
        -ComputerName $ComputerName `
        -Credential $Credential `
        -SessionOption $sessionOpt `
        -ScriptBlock $ScriptBlock `
        -ArgumentList $ArgumentList `
        -ErrorAction Stop
}
