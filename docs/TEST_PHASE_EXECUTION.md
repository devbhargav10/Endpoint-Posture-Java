# Endpoint Posture test phase

This procedure validates endpoint collection and application behavior without Cisco ISE, AWS infrastructure, or production credentials. Keep `EP_POWERSHELL_EXECUTION_ENABLED=false` until the controlled checks below pass. Do not enable ISE feeds or remediation.

## Repeatable local test model

The repository-root `docker-compose.test-model.yml` starts a dedicated PostgreSQL volume, the backend with the `sim` profile, and the frontend. It does not use Cisco ISE, the 50,000-row SQL seed, AWS, or real endpoint credentials. Flyway initializes the database and the simulator's session watcher discovers a small set of `SIM-*` endpoints. Posture goes through `PostureIngestService`; hardware reports go through `HardwareHealthService`. The dashboard reads that persisted evidence.

Prerequisites are Docker Desktop with Compose v2, Windows PowerShell 5.1 or PowerShell 7, and enough disk space for the first image build. From the repository root:

```powershell
.\scripts\test-model\Start-TestModel.ps1
.\scripts\test-model\Invoke-TestModelDemo.ps1
```

Startup prompts for a local database password and the local `admin` password without echoing either. Reuse both values while the database volume exists. The script generates separate temporary JWT and posture API keys, then removes all four secret values from its process environment after Compose starts. It waits for `/actuator/health` and prints the frontend URL. The first start builds the backend and frontend images and pulls base images.

The demo logs in through the application API, waits for a simulator-discovered endpoint, enqueues posture and hardware jobs through the authenticated job API, and verifies the resulting assessment and hardware report through their read APIs. Open `http://localhost:13000` to view the same records in the dashboard. It then runs focused failure/retry and duplicate-guard backend tests and SQLite outbox/dispatcher tests. These automated cases use the actual application services, PostgreSQL Testcontainers, SQLite, and local test HTTP endpoints. They exercise process-store reopen and lost-ack replay; they do not claim SCM service restart under the dedicated Windows identity.

Keep the database between runs with:

```powershell
.\scripts\test-model\Stop-TestModel.ps1
.\scripts\test-model\Start-TestModel.ps1
```

To recreate only this synthetic database, run `scripts\test-model\Reset-TestModel.ps1` and type `RESET TEST MODEL` when prompted. It removes the named volume for the fixed `endpoint-posture-test-model` Compose project only. This reset removes simulator data from that project and leaves other Compose projects and local PostgreSQL databases untouched. For diagnostics, use:

```powershell
docker compose -p endpoint-posture-test-model -f docker-compose.test-model.yml ps
docker compose -p endpoint-posture-test-model -f docker-compose.test-model.yml logs --tail 100 backend postgres frontend
```

Simulator provenance is visible in `SIM-*` hostnames and `SimCorp` hardware. The external Windows worker remains a separate path described below; its observations must not be labelled simulated. No service-account, WMI, DPAPI, or installed-service acceptance is inferred from the simulator or the SQLite test HTTP server.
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

On 2026-12-24, the full backend suite passed 616 tests with 0 failures, 0 errors and 0 skipped, using Testcontainers with PostgreSQL 16 and `-Duser.timezone=UTC`. The simulator-specific demo then passed 15 tests (including the new target-name regression and PostgreSQL duplicate/retry guards), and the worker SQLite handoff/dispatcher suite passed 23 tests. The live model started through `scripts/test-model/Start-TestModel.ps1`; Flyway initialized its isolated database, the backend health endpoint returned `UP`, and the frontend returned HTTP 200. `Invoke-TestModelDemo.ps1` discovered a synthetic `SIM-*` endpoint, completed posture and hardware jobs, and verified persisted posture checks and `SimCorp` hardware evidence through the authenticated APIs.

The worker suite was run on this Windows host on 2026-12-24: 122 tests, 116 passed, 1 failed, 1 errored and 4 skipped. `PowerShellRealAgentWindowsTest.realAgentsExecuteOutputOnlyAndPreserveCompletePayload` failed because the real local posture collector received access denied and returned its intentionally redacted `FAILED` envelope. `DpapiSecretProtectorTest.roundTripsThroughRealDpapi` errored because DPAPI reported the current thread user context had no loaded profile. The 4 skipped tests are live WinRM/remote endpoint checks and a non-Windows-only case. The actual identity was `LAPTOP-BFDU4UU2\CodexSandboxOffline`; `svc-posture-worker` and the `EndpointPostureWorker` service are absent. Direct probes of both `root\cimv2` and `root\StandardCimv2` were denied. A real collection, service restart, service-profile DPAPI continuity and cross-identity decryption rejection remain unverified. Do not bypass these restrictions or weaken DPAPI/WMI controls.

The Docker-backed backend suite was rerun on 2026-12-24 with the PostgreSQL-compatible timezone: 616 passed, 0 failed, 0 errors, 0 skipped. Testcontainers connected to Docker Desktop, started disposable PostgreSQL containers, and cleaned them up. The four PostgreSQL guard integration tests passed, including concurrent duplicate dispatch.

For Windows acceptance, the host administrator must first create the dedicated non-administrator `svc-posture-worker` account and install the service with the documented ACLs and a loaded profile. Log on with a profile-enabled shell as that exact identity and run the following from the repository root. The identity must have the reviewed local WMI permissions above, and the DPAPI test must execute under that same identity with its profile loaded:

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
