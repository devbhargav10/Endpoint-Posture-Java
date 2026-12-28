# Backend release readiness

**Review date:** 2026-12-23
**Current Java main:** 3546910789cb74da4f10ac0b236e754d80b42987
**Integration branch:** codex/phase2-consolidation, based on the current Java main above
**Release state:** PRs #26 and #27 are merged and their CI runs passed. Local integration work is not yet published. Live worker and endpoint acceptance is outstanding.

## Merged implementation

PR #26 enforces WinRM HTTPS on TCP 5986, validates endpoint certificate CA and name, removes HTTP/DCOM fallback, hardens DPAPI credential file ACLs, and tests the PowerShell agent integrations. Its CI run [50740401663](https://github.com/devbhargav10/Endpoint-Posture-Java/actions/runs/50740401663) passed backend, Windows worker, frontend, and image build jobs.

PR #27 standardizes user API pagination to default 25 and maximum 200, adds database-backed job filters, and adds frontend JobsTable behavior and tests. Its corrected CI run [50744654019](https://github.com/devbhargav10/Endpoint-Posture-Java/actions/runs/50744654019) passed backend, Windows worker, frontend, and image build jobs.

The main branch also contains authenticated and revocable worker enrollment, heartbeat and lifecycle state, fenced job leases, crash recovery, durable result receipts/replay, ISE TLS and XML protections, and Linux profile configuration.

## Local integration changes and evidence

The isolated integration branch adds hostname-first worker job targeting for certificate name validation, active/stale remote worker counts on System Health, and an admin-only worker inventory/enrollment/revocation interface. The existing backend image now explicitly sets SPRING_PROFILES_ACTIVE=linux; it is multi-stage, uses a JRE runtime and non-root posture account, and exposes port 8090.

Worker credential support is partial. An interactive helper can create a DPAPI CurrentUser-protected endpoint credential file under the dedicated worker identity, with a service-account/SYSTEM DACL. The worker passes only that file path to a collector and refuses to start collection when the opt-in flag is set without a valid file. It rejects credential override parameters and credential fields in remote job specs before launching PowerShell, without echoing supplied values. The WinSW default remains EP_POWERSHELL_EXECUTION_ENABLED=false.

This local file path does not complete the protected credential lifecycle: backend-scoped authorization and per-job isolation, durable credential access auditing, and a reviewed rotation/revocation workflow are still missing. The guardrails prevent credential values in job specs or process arguments; they do not provide backend credential delivery. Do not treat this partial local provisioner as production acceptance. Endpoint collection remains disabled.

### Focused checks

- Backend SystemHealthServiceTest and JobSpecFactoryTest: 15 passed, no failures or skips.
- Worker JobSpecParserTest, PowerShellExecutionConfigTest and PowerShellExecutorWindowsTest: 18 passed, no failures or skips, including credential field/argument rejection before process launch.
- Frontend System Health and API tests: 2 files, 13 tests passed.
- PowerShell scripts/WinRmSecurity.Tests.ps1: passed. Its DPAPI round-trip was skipped because the current process profile is unavailable.

### Full local checks

- Backend mvn -B clean verify -Duser.timezone=UTC: 450 tests, 0 assertion failures, 27 errors. All 27 errors came from Testcontainers classes because this environment has no usable Docker daemon. Non-container tests passed. This suite is not green.
- Worker mvn -B clean verify -Duser.timezone=UTC: 120 tests; 1 failure, 1 error, 4 skipped. The user profile was unavailable for DPAPI, and a PowerShell real-agent contract test got a sanitized failed collection payload on this host. Three skips are live WinRM cases. This suite is not green; no test was weakened to turn the failed agent payload into a pass.
- Worker mvn -B package -DskipTests: BUILD SUCCESS. Maven Shade replaced the original artifact successfully; the reported replacement failure was not reproduced.
- Frontend npm ci --prefer-offline: exit 0, with a dependency engine warning because local Node is 20.18 while a package requires 20.19+/22.13+.
- Frontend lint: exit 0, three existing React Hooks warnings. Typecheck: exit 0. Tests: 12 files, 56 passed. Production build: exit 0, 19 routes generated.
- Docker image build could not run: the Docker engine pipe was unavailable. No service, live endpoint, or AWS environment was used.

## Outstanding release gates

1. Run the backend suite and image builds with a working Docker daemon and PostgreSQL/Testcontainers.
2. Run the worker suite under a Windows service account with a loaded profile, then prove DPAPI decryption after a genuine SCM stop/start.
3. Complete backend-authorized, isolated endpoint credential delivery, durable access auditing, rotation and revocation; verify no credential content reaches job/API payloads, logs, service XML, command lines, or plaintext configuration.
4. Validate certificate-checked WinRM HTTPS against an authorized disposable endpoint, including invalid CA/name rejection and result delivery/replay.
5. Complete deployment-specific secret, TLS, database backup/restore, monitoring, and recovery review. Do not enable endpoint collection before the credential and WinRM gates pass.
