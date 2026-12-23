# Backend release readiness

**Review date:** 2026-12-23  
**Current Java main:** `5e84689dd2a99dcff56299717535c392d5fc23a2`  
**State:** The merged Java source has passing GitHub CI evidence for PRs #26, #27, and #28. Current local full Maven suites are not green because of Docker/Testcontainers and Windows host/profile constraints. Windows service, live endpoint, and live ISE acceptance remain outstanding. Endpoint collection remains disabled.

## Merged implementation and CI

- PR #26 enforces WinRM HTTPS on TCP 5986, certificate CA/name validation, no HTTP/DCOM fallback, and tighter DPAPI file ACLs. CI run [50740401663](https://github.com/devbhargav10/Endpoint-Posture-Java/actions/runs/50740401663) passed backend, Windows worker, frontend, and image jobs.
- PR #27 standardizes the shared API paging helper at default 25 / maximum 200, adds database-backed job filters and the Jobs UI. CI run [50744654019](https://github.com/devbhargav10/Endpoint-Posture-Java/actions/runs/50744654019) passed backend, Windows worker, frontend, and image jobs.
- PR #28 adds worker operational visibility and credential safeguards. CI run [51280139348](https://github.com/devbhargav10/Endpoint-Posture-Java/actions/runs/51280139348) passed backend, Windows worker, frontend, and image jobs.
- Terraform PR #2 is merged in the standalone [Endpoint-Posture-Terraform](https://github.com/devbhargav10/Endpoint-Posture-Terraform) repository. Its validation run [51280184681](https://github.com/devbhargav10/Endpoint-Posture-Terraform/actions/runs/51280184681) passed format, backend-free init, validate, TFLint, Checkov, and Trivy. This is static configuration evidence, not AWS deployment or acceptance.

## Local verification against Java main

Maven 3.9.16 runs with JVM `user.home=C:\` here although the populated dependency cache is `C:\Users\devbh\.m2\repository`. For offline verification, the process-only workaround was:

```powershell
$env:MAVEN_OPTS='-Duser.home=C:\Users\devbh'
```

No Maven settings or cache was changed.

- `mvn -o -f backend/pom.xml test`: 417 tests, 0 assertion failures, 31 errors. The errors came from Testcontainers tests because Docker was unavailable. This is not a green backend suite.
- Targeted `ApiPagingTest`: 2/2 passed.
- `mvn -o -f worker-runtime/pom.xml test`: 107 tests, 2 failures, 1 error, 1 skipped. One failure was a real-agent access denial on this host; one DPAPI error came from an unavailable user profile. The handler handoff test failed in the full run but passed a focused rerun.
- Targeted `PowerShellJobHandlerFailureTest`: 6/6 passed.
- Backend and worker `package -DskipTests`: both BUILD SUCCESS; both test source sets compiled and the worker shaded JAR was produced. These commands do not establish a green test suite.
- The S12 scale simulator was not run: PostgreSQL on localhost:5434 and `psql` were unavailable, and Docker config access was denied. Historical measurements are not post-S12 evidence.

## Credential and operational limits

Worker authentication uses a revocable enrollment credential; the Windows service must run under the same identity/profile that protects worker state with DPAPI CurrentUser. Endpoint credentials are provisioned as one worker-scoped DPAPI CurrentUser file with a restricted DACL. Backend-authorized per-job credential isolation, coordinated endpoint credential rotation/revocation, and durable endpoint credential use auditing are not implemented. Do not use the worker-scoped credential outside its approved demo endpoint group.

The WinSW service defaults `EP_POWERSHELL_EXECUTION_ENABLED=false`. Keep it false. Component tests do not prove DPAPI decryption after a genuine SCM restart or real WinRM collection.

## Acceptance still required

1. On a disposable Windows host and backend, verify the exact SCM identity, loaded profile, effective ACLs, and recent backend `lastSeenAt`.
2. Provision single-use worker enrollment as `COMPUTERNAME\svc-posture-worker`; confirm the protected state file and SQLite database are created without printing them. Install the service stopped.
3. Provision the endpoint credential under that same identity. Stop and restart through SCM; prove DPAPI CurrentUser decrypts and a pending outbox item replays exact stored bytes/hash.
4. In the authorized disposable endpoint environment, verify certificate-checked WinRM HTTPS, result delivery, response-loss retry with one effective receipt, and retention on invalid credentials or stale acknowledgement. Record only sanitized identity, timestamps, hashes, job IDs, and audit evidence.
5. For Endpoint 360, run posture, hardware, diagnostics, and security checks against a disposable endpoint; verify the resulting jobs/history and Viewer write denial. Confirm collection did not trigger ISE enforcement.
6. For ISE feed, use a nonproduction ISE and approved feed credential. Record the current rule/version, verify NONE/401 behavior, admin scope update/version/audit, nonadmin 403, eligible response/count and feed audit. Verify pxGrid Direct field/size/refresh limits, then restore the rule to NONE.

No live Windows service restart, endpoint collection, live ISE feed, or AWS change was performed for this review.
