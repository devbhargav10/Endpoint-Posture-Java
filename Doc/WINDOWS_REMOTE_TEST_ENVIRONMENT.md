# Dedicated Windows Remote-Management Test Environment (Phase H)

**Purpose:** Establish a dedicated, isolated **Windows 11 Pro / Enterprise** test endpoint (VM or spare physical machine) reachable over **WinRM HTTPS (TCP 5986)** to validate real remote inventory collection, hardware/posture assessment, and failure handling without sandboxed CIM/WMI limitations.

> [!IMPORTANT]
> This machine is a **dedicated test endpoint**, never a production target or employee workstation. Do **not** expose WinRM to the public internet, do **not** commit credentials/certificates/keys, and do **not** enable `EP_POWERSHELL_EXECUTION_ENABLED` globally.

---

## 1. Machine Setup & Configuration Checklist

- [ ] **OS:** Windows 11 Pro or Enterprise (22H2+ / 23H2 / 24H2), domain-joined or workgroup on an isolated lab/management VLAN.
- [ ] **Snapshot Baseline (if VM):** Take a clean baseline snapshot (`clean-base`) immediately after OS patching and before WinRM configuration.
- [ ] **Network Isolation:** Place the test endpoint on a private subnet/VLAN reachable **only** from the designated management/test-runner host IP. Block inbound WinRM from all other sources.
- [ ] **Disable HTTP WinRM (TCP 5985):** Remove or disable any `HTTP` WinRM listener; allow **HTTPS on TCP 5986 only**.
- [ ] **Certificate:** Provision an internal CA or test-only server authentication certificate (`CN=<test-host-fqdn-or-ip>`, EKU `Server Authentication 1.3.6.1.5.5.7.3.1`) into `Cert:\LocalMachine\My`, and trust its root/self-signed cert on the management host (`Cert:\LocalMachine\Root`).
- [ ] **WinRM HTTPS Listener:**
  ```powershell
  $thumbprint = (Get-ChildItem Cert:\LocalMachine\My | Where-Object { $_.Subject -match $env:COMPUTERNAME } | Select-Object -First 1).Thumbprint
  winrm create winrm/config/Listener?Address=*+Transport=HTTPS "@{Hostname=`"$env:COMPUTERNAME`"; CertificateThumbprint=`"$thumbprint`"}"
  winrm set winrm/config/service/auth '@{Basic="false"; Negotiate="true"; Kerberos="true"; CredSSP="false"}'
  winrm set winrm/config/service '@{AllowUnencrypted="false"}'
  ```
- [ ] **Firewall Rule (Scoped to Management Host):**
  ```powershell
  New-NetFirewallRule -DisplayName "WinRM HTTPS (Lab Management Only)" `
    -Direction Inbound -Protocol TCP -LocalPort 5986 `
    -RemoteAddress "<MANAGEMENT_HOST_IP>" -Action Allow -Profile Private,Domain
  ```
- [ ] **Snapshot Ready State:** Take a second snapshot (`winrm-ready`) so tests can be reset deterministically.

---

## 2. Dedicated Test Identity & Credential Storage

- **Dedicated Account:** Create a non-admin local (or lab-domain) account `svc-ep-winrm-test` on the test endpoint.
- **Least-Privilege Permissions:**
  - Add `svc-ep-winrm-test` to `Remote Management Users` (WinRM access).
  - Grant read-only WMI/CIM namespace permissions (`Root\CIMv2`, `Root\StandardCimv2`, `Root\Microsoft\Windows\Defender`, `Root\CIMv2\Security\MicrosoftTpm` where permitted) via `wmimgmt.msc` (`Execute Methods`, `Enable Account`, `Remote Enable`) instead of local `Administrators`.
  - For **insufficient-permissions** negative tests, create a second unprivileged account `svc-ep-winrm-denied` without WMI/WinRM rights.
- **Credential Storage:**
  - On the management host, store credentials using `scripts/Save-PostureCredential.ps1` (Windows DPAPI `Export-Clixml` to a local path outside the Git repo, e.g., `C:\ProgramData\EndpointPostureTest\posture_common_cred.xml`).
  - **Never** commit `*.xml`, `*.pfx`, `*.key`, `*.pem`, or passwords to Git.

---

## 3. Read-Only Inventory Collection vs. Remote PowerShell Execution

- **Inventory Collection:** Uses `posture_agent.ps1` (`POSTURE_CHECK`) and `hardware_health_agent.ps1` (`HARDWARE_CHECK`) with `-OutputOnly` during validation, querying CIM/WMI read-only classes.
- **Remote Execution Guardrail:** Keep `EP_POWERSHELL_EXECUTION_ENABLED=false` globally in worker/backend configs. Only enable constrained, allowlisted execution on an isolated test runner when explicitly executing the Phase H test suite.
- **Inventory Fields Targeted:**
  - **OS & Identity:** Caption, version, build, architecture, hostname, serial number (`Win32_OperatingSystem`, `Win32_BIOS`).
  - **Hardware / CPU / Memory:** Processor model/cores, physical memory capacity & utilization (`Win32_Processor`, `Win32_PhysicalMemory`).
  - **TPM (where permitted):** Spec version, enabled/activated status (`Win32_Tpm`); must degrade gracefully if restricted or absent.
  - **Network Adapters:** Primary IP, MAC, link status (`Win32_NetworkAdapterConfiguration` / `Get-NetAdapter`).
  - **Installed Applications & Services:** Registry uninstall keys, running/stopped service states.
  - **Firewall, Defender & Windows Update:** Profile states (`Domain`, `Private`, `Public`), Defender real-time/signature status, recent hotfixes (`Win32_QuickFixEngineering`).

---

## 4. Inventory Collection & Failure-Mode Test Matrix

| Test Case | Target / Condition | Expected `collectionOutcome` / Behavior |
|---|---|---|
| **T1: Successful Auth & Posture** | Valid `EP_WINRM_TEST_HOST` + `svc-ep-winrm-test` | `SUCCESS` or `PARTIAL` with `checks`, `inventory`, `hardware`, `collectedAt` |
| **T2: Hardware Inventory** | Valid host + `hardware_health_agent.ps1` | `SUCCESS` or `PARTIAL` with `endpoint`, `cpuMemory`, `storage`, `hardwareEvents` |
| **T3: Restricted / Unavailable Fields** | Non-admin account without TPM/Defender WMI | `PARTIAL` (or `SUCCESS` with warnings) — no crash; missing fields null/omitted cleanly |
| **T4: Insufficient Permissions** | `svc-ep-winrm-denied` | `FAILED` with non-zero exit and diagnostic error in `errors[]` |
| **T5: Unreachable Machine** | Non-routable/closed host (`192.0.2.1` or closed port) | `FAILED` or `WINRM_UNAVAILABLE` (`diagnostic_agent.ps1` / `security_indicator_agent.ps1`) |
| **T6: Authentication Failure** | Invalid username/password | `FAILED` with authentication error in `errors[]` |
| **T7: Timeout Handling** | Low `-CimOperationTimeoutSec` / `-WinRmOpenTimeoutSec` | Bounded termination, non-zero exit or `FAILED` / `WINRM_UNAVAILABLE` |
| **T8: Malformed Response** | Simulated truncated/non-JSON stdout in `PowerShellExecutor` | Rejected cleanly by `PowerShellJobHandler` without crashing worker |

---

## 5. Running the Gated Integration Tests

1. Set environment variables in an unsandboxed PowerShell session on the management host:
   ```powershell
   $env:EP_WINRM_ALLOW_REMOTE_TEST = "true"
   $env:EP_WINRM_TEST_HOST = "<TEST_VM_FQDN_OR_IP>"
   $env:EP_WINRM_CRED_PATH = "C:\ProgramData\EndpointPostureTest\posture_common_cred.xml"
   ```
2. Run the `worker-runtime` suite:
   ```powershell
   mvn -f worker-runtime/pom.xml test "-Dtest=WinRmRemoteEndpointIntegrationTest"
   ```
   *(When `EP_WINRM_ALLOW_REMOTE_TEST` or `EP_WINRM_TEST_HOST` is unset, live remote tests are skipped automatically while offline contract/error-handling tests still run.)*

---

## 6. Known Implementation Gaps Identified During Phase H.1 Audit

1. **HTTPS (`-UseSsl` / TCP 5986) Not Yet Wired in Agent Scripts:**
   - `scripts/posture_agent.ps1` currently attempts DCOM first (`New-CimSessionOption -Protocol Dcom`) and falls back to `New-CimSession` without `-SessionOption (New-CimSessionOption -UseSsl)` (defaulting to HTTP 5985).
   - `scripts/diagnostic_agent.ps1` and `scripts/security_indicator_agent.ps1` call `Invoke-Command` without `-UseSSL` (defaulting to HTTP 5985).
   - **Action Required:** Add an opt-in `-UseSsl` switch (or `EP_WINRM_USE_SSL`) to the agent scripts before enforcing a strict 5986-only firewall on the test VM.
2. **DPAPI Credential ACLs:**
   - `scripts/Save-PostureCredential.ps1` encrypts `posture_common_cred.xml` with Windows DPAPI (`Export-Clixml`, ignored by `.gitignore`), but does not explicitly tighten NTFS file ACLs on the `.xml` file. Restricting NTFS permissions to the service/runner account is recommended as defense-in-depth.

---

## 6. Resetting & Repeating Tests

1. Power off or pause the test VM.
2. Restore the `winrm-ready` VM snapshot.
3. Boot the VM, verify `Test-WSMan -ComputerName <TEST_VM_FQDN_OR_IP> -UseSSL`, and re-run the test suite.
4. For physical machines, run a documented reset script that clears temporary test artifacts/logs and restores baseline firewall/service state.
