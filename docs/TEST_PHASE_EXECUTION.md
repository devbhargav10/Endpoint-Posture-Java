# Endpoint Posture test phase

This procedure validates endpoint collection and application behavior without Cisco ISE, AWS infrastructure, or production credentials. Keep `EP_POWERSHELL_EXECUTION_ENABLED=false` until the controlled checks below pass. Do not enable ISE feeds or remediation.

## Test paths

### Built-in simulator

The `sim` Spring profile replaces `AgentRunner` with `SimulatedAgentRunner`. It recognizes the same job command arguments built by `JobWorker`. Posture reports call the production `PostureIngestService`; hardware reports call the production `HardwareHealthService` and resolve the seeded endpoint by its stable simulated MAC. The fake ISE session client and reporter are also profile scoped. Simulator endpoints use `10.x.x.x`, `02:00:...` MAC addresses, `SIM-xxxxx` hostnames, `SimCorp` hardware, and synthetic Windows 11 data. These are generated observations, not measurements of a computer.

Use a dedicated PostgreSQL simulation database. Never point this profile at a shared or production database: `scripts/sim/seed_50k.sql` inserts 50,000 synthetic endpoint records.

```powershell
# From repository root; configure a local PostgreSQL instance and a separate DB first.
$env:DB_URL = 'jdbc:postgresql://localhost:5434/endpoint_posture_sim?tcpKeepAlive=true'
$env:DB_USERNAME = 'ep_app'
$env:DB_PASSWORD = '<local simulation database password>'
psql -h localhost -p 5434 -U ep_app -d endpoint_posture_sim -f scripts/sim/seed_50k.sql
Set-Location backend
.\start-sim.ps1
```

Sign in to the local application and inspect endpoints, posture, hardware health, inventory and job history. The simulator uses normal application job creation, dispatch, result handling, and production ingestion services for posture and hardware. Failure injection is controlled by `app.sim.failure-percent`; simulator timing is controlled by `app.sim.job-seconds`. The current simulator emits synthetic data and is a scale/load tool; it is not an external worker protocol simulator. It does not, by itself, prove worker authentication, RBAC, audit, remote pagination or HTTP idempotency.

### External Windows EC2 test endpoint

First inspect the instance OS and current worker/backend configuration. A Windows Server instance is required to run `worker-runtime` and the PowerShell collectors. A Linux instance cannot run the existing Windows collector path. No AWS SDK or application AWS integration is needed. The EC2 instance can serve as both the worker and the endpoint under test: the worker runs PowerShell locally and reports its own identity. Local collection needs no inbound WinRM. For a separate target, the supported transport is WinRM HTTPS on TCP 5986; DCOM is not supported. The worker identity needs read access to the local or remote CIM namespaces used by the agents (`root\cimv2` and `root\StandardCimv2`), plus endpoint-specific firewall and registry access required by the selected checks. Do not grant local administrator solely to make collection pass; validate the exact provider permissions for a dedicated least-privilege identity.

For a same-instance test, no inbound rule is needed for collection. Permit outbound HTTPS from the EC2 security group to the test backend and establish the worker using the documented single-use enrollment token. Restrict backend ingress to the test worker's egress address/security-group path as supported by the chosen environment. Do not put enrollment tokens, worker keys, API keys or endpoint passwords in command-line arguments, source control or logs.

On the Windows instance, install the supported Java runtime matching the worker build, Windows PowerShell 5.1, and the project scripts plus worker JAR. Use the dedicated local identity `COMPUTERNAME\svc-posture-worker` described in `deploy/WORKER-DEPLOYMENT.md`; it needs Log on as a service, Read/Execute on installation files, Modify on private data/log directories, and only reviewed CIM/WMI read permissions on the endpoint. It must not be a local administrator. Set `EP_SCRIPTS_DIRECTORY` to the scripts folder and `EP_WORKER_DATA_DIRECTORY` to persistent local storage with ACLs limited to that identity. The worker identity must be the same Windows identity used to protect and later unprotect its DPAPI state. Its user profile must be loaded for DPAPI CurrentUser. Initialize credentials from a profile-enabled shell under that account and verify service restart continuity before collection. A same-instance endpoint does not use `EP_ENDPOINT_CREDENTIAL_FILE`; a separate endpoint credential file is only for an approved remote collection path. Never copy DPAPI data between identities or include it in the repository. The worker requires DNS and outbound TCP 443 to the backend. For a separate endpoint, allow only WinRM HTTPS on TCP 5986, validate its certificate, configure target CIM permissions and firewall, and use an approved least-privilege read-only account. HTTP WinRM, DCOM and certificate bypass are unsupported. Do not open broad inbound RPC ranges to the internet.

Start with execution disabled. Verify enrollment/heartbeat and worker authentication with execution disabled. Then, only for the controlled acceptance window, set `EP_POWERSHELL_EXECUTION_ENABLED=true` for the test worker process, restart it, and run one posture job and one hardware job against the explicitly identified test endpoint. Restore `false` after the check. This toggle is an acceptance gate, not a production default.

```powershell
# Set only in the controlled test worker process environment; never persist in source control.
$env:EP_BACKEND_URL = 'https://<test-backend-host>'
$env:EP_ENROLLMENT_TOKEN = '<single-use test enrollment token>'
$env:EP_POWERSHELL_EXECUTION_ENABLED = 'false'
$env:EP_SCRIPTS_DIRECTORY = 'C:\EndpointPosture\scripts'
$env:EP_WORKER_DATA_DIRECTORY = 'C:\ProgramData\EndpointPostureWorker'
java -jar .\worker-runtime-0.1.0-SNAPSHOT.jar

# After enrollment and disabled-mode checks, stop the worker. Start a controlled window:
$env:EP_ENROLLMENT_TOKEN = $null
# Set this only for an approved separate endpoint; omit it for same-instance collection.
$env:EP_ENDPOINT_CREDENTIAL_FILE = 'C:\ProgramData\EndpointPostureWorker\endpoint-credential.xml'
$env:EP_POWERSHELL_EXECUTION_ENABLED = 'true'
java -jar .\worker-runtime-0.1.0-SNAPSHOT.jar
```

Queue only the two test jobs from the authenticated application for the EC2 endpoint. Confirm endpoint MAC/hostname/OS, hardware manufacturer/model/serial and scores, posture checks, job and assessment history, and audit records. Confirm unauthorized roles are denied, pagination metadata and stable ordering are correct, duplicate result delivery is safely acknowledged, stale/fenced jobs cannot alter current results, and invalid payloads fail without leaking secrets. Stop the worker and restore execution to `false` after evidence capture. The worker's SQLite outbox is durable local state under the worker data directory: it should remain on disk during a network interruption; verify delivery resumes after connectivity returns and only a matching backend receipt marks a result delivered. Preserve the database and its WAL/SHM files during normal shutdown; do not delete or copy them to clear an unresolved result.

For an installed worker service, shut it down through SCM and verify its process exited before inspecting or backing up outbox files:

```powershell
.\deploy\Stop-PostureWorkerService.ps1
Get-CimInstance Win32_Service -Filter "Name='EndpointPostureWorker'" |
  Select-Object Name, StartName, State, ProcessId
```

The stop script refuses an unexpected service identity and does not force-kill a remaining process. If it times out, preserve the SQLite database and sidecars and investigate before restarting.

## Data comparison and interpretation

| Area | EC2 collected | Simulator |
|---|---|---|
| Identity | Actual Windows hostname, MAC, IP and OS reported by CIM/local PowerShell | Deterministic `SIM-xxxxx`, `02:00:...` MAC and `10.x.x.x` identity |
| Hardware | Actual manufacturer/model/serial, CPU/memory/storage/battery and event observations available on that instance | `SimCorp`/`Sim Laptop`, `SIM-SN-*`, generated scores/events |
| Posture | Actual firewall, ports and installed app checks, subject to permissions and collection availability | Generated check statuses and synthetic apps/ports/processes |
| Ingestion | PowerShell JSON contract through worker result flow and authenticated backend ingestion | Same application job lifecycle; posture uses `PostureIngestService`, hardware calls `HardwareHealthService` directly |
| Provenance | Real observations from the named test instance, with collection timestamps and worker/job evidence | Synthetic values marked by SIM identity and hardware `rawReport.sim`; never report as real endpoint observations |

Simulator unit coverage verifies the production posture ingestion and hardware health service calls, synthetic identity and report marker, a failed attempt followed by a successful retry, rejection of unsupported agent types, and profile selection that excludes the local PowerShell process runner. Successful duplicate simulator execution is guarded by a transaction-scoped lock on the job row and a check for existing successful posture inventory or hardware evidence; prior failed evidence does not block a retry. Hardware simulation calls the production service directly; it does not exercise the PowerShell JSON transport/parser. Simulator jobs still enter through normal authenticated job APIs and job authorization/audit handling; the simulator runner itself does not replace those API checks. The external worker path is required to validate worker authentication, lease fencing and durable delivery. Both paths should be compared through the same UI/API reads and access controls, while preserving their provenance differences.

## Automated checks

Run focused simulator coverage (the PostgreSQL-backed guard test requires Docker) and the existing worker suite from the repository root:

```powershell
$env:MAVEN_OPTS = '-Duser.home=C:\Users\<windows-user>'
mvn -o -f backend/pom.xml '-Duser.timezone=UTC' '-Dtest=SimIdentityTest,SimulatedAgentRunnerTest,SimulatedJobResultGuardTest,SimulatedJobResultGuardPostgresTest' test
mvn -o -f worker-runtime/pom.xml test
```

Use a Docker-capable environment for backend tests annotated with Testcontainers. The PostgreSQL guard integration tests use the migrated schema to check duplicate posture/hardware evidence, retry after failed writes, transaction rollback, and concurrent dispatch serialization. The backend CI uses `-Duser.timezone=UTC`; on the local Windows host, PostgreSQL rejected the JVM default `Asia/Calcutta`, so use a valid PostgreSQL timezone such as UTC. Windows PowerShell process execution and DPAPI acceptance require a Windows worker under the intended service identity; mocked and cross-platform tests are not that evidence. Frontend checks are documented in `frontend/package.json` and should be run with the local supported Node toolchain.

On 2026-12-24, the focused worker tests reproduced both prior failures. `PowerShellRealAgentWindowsTest.realAgentsExecuteOutputOnlyAndPreserveCompletePayload` failed on the local posture script. Running its first required WMI query separately as the current test identity produced `Microsoft.Management.Infrastructure.CimException: Access denied`, HRESULT `0x80041003`, for `root\cimv2:Win32_OperatingSystem`. The test process is `LAPTOP-BFDU4UU2\codexsandboxoffline`, not the documented `COMPUTERNAME\svc-posture-worker`; this is an environment permission failure, not evidence of a collector regression. The production script intentionally avoids exposing raw CIM exception details in its result envelope. `DpapiSecretProtectorTest.roundTripsThroughRealDpapi` failed with DPAPI's exact message that the current thread user context has no loaded profile. This sandbox does not provide a valid profile-loaded service-token context. Do not bypass either restriction or weaken DPAPI. The full worker suite ran 122 tests: 1 failure, 1 error, 4 skipped; 116 passed. The focused simulator command ran 14 tests: 10 simulator unit tests and 4 PostgreSQL guard tests; all 14 passed.

The Docker-backed backend suite was rerun on 2026-12-24 with the PostgreSQL-compatible timezone: 615 passed, 0 failed, 0 errors, 0 skipped. Testcontainers connected to Docker Desktop, started disposable PostgreSQL containers, and cleaned them up. The four PostgreSQL guard integration tests passed, including concurrent duplicate dispatch.

For Windows acceptance, log on with a profile-enabled shell as the exact worker service identity and run the following from the repository root. The identity must have the reviewed local WMI permissions above, and the DPAPI test must execute under that same identity with its profile loaded:

```powershell
$env:MAVEN_OPTS = '-Duser.home=C:\Users\<service-profile>'
mvn -o -f worker-runtime/pom.xml '-Duser.timezone=UTC' '-Dtest=PowerShellRealAgentWindowsTest,DpapiSecretProtectorTest' test
```

Record the account, profile-loaded state, WMI namespace permissions and complete focused test summary. This acceptance is still pending on a genuine Windows worker account. Do not classify the current sandbox run as Windows service acceptance.

Use this preflight in that profile-enabled shell before running Maven. It checks the account and loaded user hive, then exercises the two namespaces used by the local posture collector. A failure is an acceptance blocker; do not work around it by granting broad administrator rights.

```powershell
$expectedIdentity = "$env:COMPUTERNAME\svc-posture-worker"
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
if ($identity.Name -ine $expectedIdentity) { throw "Expected $expectedIdentity; running as $($identity.Name)." }
if (-not (Test-Path "Registry::HKEY_USERS\$($identity.User.Value)")) { throw 'The service account profile hive is not loaded.' }
Get-CimInstance Win32_OperatingSystem -ErrorAction Stop | Select-Object Caption, CSName
Get-CimInstance -Namespace ROOT\StandardCimv2 -ClassName MSFT_NetFirewallProfile -ErrorAction Stop |
  Select-Object Name, Enabled
```

## Known boundaries

- EC2 instance state (OS, power state, addresses, IAM role and security groups) must be inspected by the operator before setup; this procedure does not assume an instance exists or provision one.
- Backend and worker builds do not prove Windows CIM/WinRM access or successful real endpoint collection.
- Do not enable a live ISE feed or use an ISE session as the source for these checks.
- Keep operator-controlled Cisco ISE actions separate from collection and posture assessment.
