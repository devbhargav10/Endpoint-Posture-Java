<#
.SYNOPSIS
Provision the demo collection credential under the Windows worker identity.
.DESCRIPTION
Prompts interactively and stores only an Export-Clixml DPAPI CurrentUser-protected
credential. The protected file DACL grants access only to the current service identity
and LocalSystem. Run under the worker service account's interactive profile. Never pass
an endpoint password through arguments, environment variables, or configuration.
#>
[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'High')]
param(
    [string]$CredentialPath = "$env:ProgramData\EndpointPostureWorker\credentials\posture_common_cred.xml",
    [string]$ExpectedServiceAccount = "$env:COMPUTERNAME\svc-posture-worker"
)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($env:ProgramData)) { throw 'ProgramData is not defined.' }
$expected = [Security.Principal.NTAccount]::new($ExpectedServiceAccount).Translate([Security.Principal.SecurityIdentifier])
$current = [Security.Principal.WindowsIdentity]::GetCurrent().User
if ($null -eq $current -or $current.Value -ne $expected.Value) {
    throw 'Run this provisioning script interactively as the dedicated EndpointPostureWorker service account.'
}

$root = [IO.Path]::GetFullPath((Join-Path $env:ProgramData 'EndpointPostureWorker')).TrimEnd('\')
$path = [IO.Path]::GetFullPath($CredentialPath)
$expectedPath = [IO.Path]::GetFullPath((Join-Path $root 'credentials\posture_common_cred.xml'))
if (-not $path.Equals($expectedPath, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Credential path must be exactly $expectedPath."
}
if (-not (Test-Path -LiteralPath $root -PathType Container)) { throw 'Worker data directory has not been staged.' }
if ((Get-Item -LiteralPath $root -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw 'Worker data directory cannot be a reparse point.'
}
$directory = Split-Path -Parent $path
if (-not (Test-Path -LiteralPath $directory -PathType Container)) {
    New-Item -ItemType Directory -Path $directory -ErrorAction Stop | Out-Null
}
if ((Get-Item -LiteralPath $directory -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw 'Credential directory cannot be a reparse point.'
}
if (Test-Path -LiteralPath $path) { throw 'A protected endpoint credential already exists; use the documented rotation procedure.' }

$credential = Get-Credential -Message 'Least-privilege account authorized for the demo Windows endpoints'
if ($null -eq $credential -or $credential.Password.Length -eq 0) { throw 'A non-empty endpoint credential is required.' }
$temporary = Join-Path $directory ('.posture_common_cred.' + [Guid]::NewGuid().ToString('N') + '.tmp')
try {
    [void][IO.File]::Create($temporary).Dispose()
    $acl = [Security.AccessControl.FileSecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($sid in @($current, [Security.Principal.SecurityIdentifier]::new(
            [Security.Principal.WellKnownSidType]::LocalSystemSid, $null))) {
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
            $sid, [Security.AccessControl.FileSystemRights]::FullControl,
            [Security.AccessControl.AccessControlType]::Allow))
    }
    Set-Acl -LiteralPath $temporary -AclObject $acl -ErrorAction Stop
    Export-Clixml -InputObject $credential -LiteralPath $temporary -ErrorAction Stop
    Set-Acl -LiteralPath $temporary -AclObject $acl -ErrorAction Stop
    $verified = Import-Clixml -LiteralPath $temporary -ErrorAction Stop
    if ($verified.UserName -ne $credential.UserName -or $verified.Password.Length -eq 0) {
        throw 'Protected credential read-back did not match the supplied account.'
    }
    if ($PSCmdlet.ShouldProcess($path, 'Write a DPAPI CurrentUser-protected endpoint credential with service-account-only DACL')) {
        Move-Item -LiteralPath $temporary -Destination $path -ErrorAction Stop
        Set-Acl -LiteralPath $path -AclObject $acl -ErrorAction Stop
        $finalAcl = Get-Acl -LiteralPath $path -ErrorAction Stop
        $allowed = @($finalAcl.Access | Where-Object {
            $_.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow -and
            -not $_.IsInherited -and
            $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -in @($current.Value, 'S-1-5-18')
        })
        if (-not $finalAcl.AreAccessRulesProtected -or $allowed.Count -ne 2 -or @($finalAcl.Access).Count -ne 2) {
            Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
            throw 'Final credential DACL did not match the service-account and LocalSystem policy.'
        }
    }
    Write-Host 'DPAPI-protected endpoint credential initialized for the worker identity; password was not displayed or logged.'
} finally {
    $credential = $null
    $verified = $null
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force -ErrorAction SilentlyContinue }
}
