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
- [ ] **Approved test hostname:** Use a private lab DNS name under the reserved `.test` suffix, such as `ep-winrm-01.endpoint-posture.test`. Do not use an IP, public production name, URL, or wildcard. Resolve this name only on the isolated test network.
- [ ] **Certificate:** Provision a server-auth certificate with a matching DNS SAN (`ep-winrm-01.endpoint-posture.test`, EKU `1.3.6.1.5.5.7.3.1`) into `Cert:\LocalMachine\My`, and trust its issuing CA on the management host (`Cert:\LocalMachine\Root`). The agents perform normal certificate-chain and hostname validation; no bypass switches are supported.
- [ ] **WinRM HTTPS Listener:**
  ```powershell
  $testFqdn = "ep-winrm-01.endpoint-posture.test"
  $thumbprint = (Get-ChildItem Cert:\LocalMachine\My | Where-Object { $_.DnsNameList.Unicode -contains $testFqdn } | Select-Object -First 1).Thumbprint
  if (-not $thumbprint) { throw "No trusted server certificate with the expected DNS SAN was found." }
  winrm create winrm/config/Listener?Address=*+Transport=HTTPS "@{Hostname=`"$testFqdn`"; CertificateThumbprint=`"$thumbprint`"}"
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
  - Create the credential directory with access limited to the dedicated Windows test account and SYSTEM.
  - On the management host, store credentials using `scripts/Save-PostureCredential.ps1 -Path C:\ProgramData\EndpointPostureTest\posture_common_cred.xml`. Initialization fails unless the credential file's inheritance is disabled and its only explicit full-control principals are the current user and SYSTEM.
  - **Never** commit `*.xml`, `*.pfx`, `*.key`, `*.pem`, or passwords to Git.
  - The script does not print the credential path or password. DPAPI data remains tied to the same Windows user and machine.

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
| **T5: Unreachable Machine** | Approved `.test` lab hostname with closed/unreachable 5986 | `FAILED` or `WINRM_UNAVAILABLE` (`diagnostic_agent.ps1` / `security_indicator_agent.ps1`) |
| **T6: Authentication Failure** | Invalid username/password | `FAILED` with authentication error in `errors[]` |
| **T7: Timeout Handling** | Low `-CimOperationTimeoutSec` / `-WinRmOpenTimeoutSec` | Bounded termination, non-zero exit or `FAILED` / `WINRM_UNAVAILABLE` |
| **T8: Malformed Response** | Simulated truncated/non-JSON stdout in `PowerShellExecutor` | Rejected cleanly by `PowerShellJobHandler` without crashing worker |

---

## 5. Running the Gated Integration Tests

1. Set environment variables in an unsandboxed PowerShell session on the management host:
   ```powershell
   $env:EP_WINRM_ALLOW_REMOTE_TEST = "true"
   $env:EP_WINRM_TEST_HOST = "ep-winrm-01.endpoint-posture.test"
   $env:EP_WINRM_APPROVED_TEST_HOST = "ep-winrm-01.endpoint-posture.test"
   $env:EP_WINRM_CRED_PATH = "C:\ProgramData\EndpointPostureTest\posture_common_cred.xml"
   $env:EP_WINRM_USE_SSL = "true"
   $env:EP_POWERSHELL_EXECUTION_ENABLED = "false"
   ```
2. Run the `worker-runtime` suite:
   ```powershell
   mvn -f worker-runtime/pom.xml clean verify "-Dtest=WinRmRemoteEndpointIntegrationTest"
   ```
   Live calls require both `EP_WINRM_ALLOW_REMOTE_TEST=true` and `EP_WINRM_TEST_HOST`. Before a call can start, the test additionally requires an existing `EP_WINRM_CRED_PATH`, an exact normalized match with `EP_WINRM_APPROVED_TEST_HOST`, and both names under reserved `.test`. IPs, URLs, wildcards, public DNS suffixes, blank values, and mismatches fail before `ProcessBuilder` starts. Leave the live opt-in unset in CI and ordinary local runs.

## 6. Evidence levels and troubleshooting

1. **Static syntax validation:** PowerShell parser checks confirm that scripts parse; they do not execute commands or prove connection behavior.
2. **Offline deterministic tests:** `scripts/WinRmSecurity.Tests.ps1` verifies HTTP downgrade rejection, HTTPS/5986 parameters, ACL enforcement/failure, and DPAPI serialization when the test account's Windows profile is loaded.
3. **Windows CI:** Runs those PowerShell tests and the Windows worker Maven suite. It validates Windows-hosted offline behavior only.
4. **Live WinRM integration:** Runs only against the exact approved `.test` lab hostname and requires trusted CA/SAN, a scoped TCP 5986 firewall rule, reachable host, and valid DPAPI credentials. No live WinRM pass is claimed.

The offline credential test verifies same-user DPAPI round-trip when a usable user profile is available, the exact user-and-SYSTEM ACL, and temporary-file cleanup. A direct DPAPI denial test under a second Windows identity is not automated; it requires a separate test account. The restrictive file ACL prevents that identity from reading the credential file.

If transport setup fails, check the endpoint's HTTPS listener, TCP 5986 firewall source scope, the expected DNS SAN, CA trust on the runner, and account WMI/CIM permissions. Do not enable HTTP 5985, DCOM fallback, or certificate validation bypasses as a workaround. A defined `EP_WINRM_USE_SSL` value must be `true`; `false` and all invalid values fail closed. The variable may instead be unset, which still uses HTTPS.

---

## 6. Resetting & Repeating Tests

1. Power off or pause the test VM.
2. Restore the `winrm-ready` VM snapshot.
3. Boot the VM, verify `Test-WSMan -ComputerName <APPROVED_TEST_VM_FQDN> -UseSSL`, then set the exact approved-host environment variables and run the opt-in integration suite.
4. For physical machines, run a documented reset script that clears temporary test artifacts/logs and restores baseline firewall/service state.
