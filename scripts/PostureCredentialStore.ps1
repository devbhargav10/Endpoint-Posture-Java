function Set-PostureCredentialFileAcl {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$LiteralPath,
        [scriptblock]$ApplyAcl = {
            param($Path, $AclObject)
            Set-Acl -LiteralPath $Path -AclObject $AclObject -ErrorAction Stop
        }
    )

    $path = [System.IO.Path]::GetFullPath($LiteralPath)
    if (-not [System.IO.File]::Exists($path)) {
        throw "Credential ACL target must be an existing file."
    }

    $userSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    $systemSid = [System.Security.Principal.SecurityIdentifier]::new(
        [System.Security.Principal.WellKnownSidType]::LocalSystemSid, $null)

    $expectedSids = @($userSid.Value, $systemSid.Value) | Sort-Object
    $isExpectedAcl = {
        param($Candidate)
        if (-not $Candidate.AreAccessRulesProtected) { return $false }
        $candidateRules = @($Candidate.Access)
        if ($candidateRules.Count -ne 2) { return $false }
        $candidateSids = @()
        foreach ($candidateRule in $candidateRules) {
            try {
                $candidateSids += $candidateRule.IdentityReference.Translate(
                    [System.Security.Principal.SecurityIdentifier]).Value
            } catch { return $false }
            if ($candidateRule.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow -or
                    $candidateRule.FileSystemRights -ne [System.Security.AccessControl.FileSystemRights]::FullControl -or
                    $candidateRule.IsInherited -or $candidateRule.InheritanceFlags -ne [System.Security.AccessControl.InheritanceFlags]::None) {
                return $false
            }
        }
        return (($candidateSids | Sort-Object) -join ',' -eq ($expectedSids -join ','))
    }

    $existing = Get-Acl -LiteralPath $path -ErrorAction Stop
    if (& $isExpectedAcl $existing) { return }

    # Build a DACL-only descriptor. Reusing the descriptor from Get-Acl also
    # asks Set-Acl to restore owner/group metadata, which can fail for a
    # standard user after Export-Clixml has replaced the temporary file.
    $acl = [System.Security.AccessControl.FileSecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new(
        $userSid, [System.Security.AccessControl.FileSystemRights]::FullControl,
        [System.Security.AccessControl.AccessControlType]::Allow))
    $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new(
        $systemSid, [System.Security.AccessControl.FileSystemRights]::FullControl,
        [System.Security.AccessControl.AccessControlType]::Allow))

    & $ApplyAcl $path $acl

    $verified = Get-Acl -LiteralPath $path -ErrorAction Stop
    if (-not (& $isExpectedAcl $verified)) {
        throw "Credential file ACL does not match the required user-and-SYSTEM policy."
    }
}

function Save-PostureCredentialFile {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][System.Management.Automation.PSCredential]$Credential,
        [Parameter(Mandatory = $true)][string]$Path,
        [scriptblock]$ApplyAcl = {
            param($FilePath, $AclObject)
            Set-Acl -LiteralPath $FilePath -AclObject $AclObject -ErrorAction Stop
        }
    )

    $destination = [System.IO.Path]::GetFullPath($Path)
    $directory = [System.IO.Path]::GetDirectoryName($destination)
    if (-not [System.IO.Directory]::Exists($directory)) {
        throw "Credential directory must exist before initialization."
    }

    $temporary = Join-Path $directory ("." + [System.IO.Path]::GetFileName($destination) + "." +
        [Guid]::NewGuid().ToString("N") + ".tmp")
    try {
        [void][System.IO.File]::Create($temporary).Dispose()
        Set-PostureCredentialFileAcl -LiteralPath $temporary -ApplyAcl $ApplyAcl
        Export-Clixml -InputObject $Credential -LiteralPath $temporary -ErrorAction Stop
        Set-PostureCredentialFileAcl -LiteralPath $temporary -ApplyAcl $ApplyAcl
        Move-Item -LiteralPath $temporary -Destination $destination -Force -ErrorAction Stop
        Set-PostureCredentialFileAcl -LiteralPath $destination -ApplyAcl $ApplyAcl
    } catch {
        $failureType = $_.Exception.GetType().Name
        throw [System.InvalidOperationException]::new(
            "Secure credential initialization failed ($failureType); no credential was confirmed as stored.")
    } finally {
        if (Test-Path -LiteralPath $temporary) {
            Remove-Item -LiteralPath $temporary -Force -ErrorAction SilentlyContinue
        }
    }
}
