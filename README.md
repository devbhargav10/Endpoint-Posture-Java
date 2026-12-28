# Endpoint Posture & Compliance Platform

A test-phase dashboard and API for endpoint visibility, posture assessment, and compliance evidence. The current focus is validating the application with synthetic data and an isolated Windows test-host workflow.

**Current status:** this project is in a controlled test phase. It is not currently connected to a live Cisco ISE deployment or deployed to AWS. Collection and analysis do not automatically enforce policy or remediate endpoints.

## Current test architecture

```text
                  ┌─────────────────────────────┐
                  │       Next.js dashboard     │
                  └──────────────┬──────────────┘
                                 │
                                 ▼
                  ┌─────────────────────────────┐
                  │    Spring Boot API          │
                  │    Java 21                  │
                  └──────────────┬──────────────┘
                                 │
                                 ▼
                         PostgreSQL 16
                                 ▲
                 ┌───────────────┴───────────────┐
                 │                               │
       Built-in simulator              Separate Windows test host
       Spring `sim` profile            PowerShell collectors
       synthetic measurements          Worker API + SQLite outbox
```

The simulator exercises the application's ingestion and assessment services without requiring a live endpoint or ISE connection. A separate Windows test host (potentially a dedicated Windows EC2 instance) is the environment for running PowerShell collectors during isolated testing. The Linux backend does not launch `powershell.exe`.

The Windows worker runtime supports an HTTPS worker API and a durable SQLite result outbox. Automated PowerShell execution remains disabled by default (`EP_POWERSHELL_EXECUTION_ENABLED=false`). Do not enable it until the test endpoint permissions, credential provisioning, and collection contract have been reviewed and accepted.

## Test paths

1. **Built-in simulator:** activate the Spring `sim` profile. The simulated runner replaces the normal agent runner and submits synthetic posture and hardware measurements through the application's ingestion services.
2. **Separate Windows test host:** use an isolated Windows machine to run the existing PowerShell collectors against approved test endpoints. The worker API and durable local outbox provide the result handoff path. Keep the execution opt-in disabled until the credential and endpoint-access prerequisites are satisfied.

These are test methods. They do not represent a live Cisco ISE integration, production endpoint rollout, or AWS deployment.

## Components

| Component | Stack | Current scope |
| --- | --- | --- |
| Backend | Java 21, Spring Boot 3.5, Spring Security/JWT, JPA, Flyway | API, posture and hardware ingestion, assessment, job and worker lifecycle, and operator-controlled action code. Live ISE connectivity is outside the current test phase. |
| Database | PostgreSQL 16 | Flyway-managed schema and evidence storage (V1–V33, V5–V7 intentionally absent). |
| Frontend | Next.js 16, React 19, TypeScript, Tailwind, Vitest | Dashboard, login, role-aware navigation, and API client. |
| Worker | Windows Java 21 runtime | Separately packaged worker with enrolled identity, DPAPI-protected local state, WinRM HTTPS transport, and durable SQLite result outbox. Automated PowerShell execution is opt-in and disabled by default. |
| Infrastructure | Terraform, AWS provider 6.62 | Separate [Endpoint-Posture-Terraform](https://github.com/devbhargav10/Endpoint-Posture-Terraform) repository for AWS deployment; see [AWS deployment readiness guide](docs/aws-deployment/README.md). |

## Run locally with Docker Compose

PowerShell example that generates local-only values in the current shell (nothing is written to source control):

```powershell
function New-LocalSecret {
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  [Convert]::ToBase64String($bytes)
}
$env:POSTGRES_PASSWORD = New-LocalSecret
$env:JWT_SECRET = New-LocalSecret
$env:SEED_ADMIN_PASSWORD = New-LocalSecret
$env:POSTURE_API_KEY = New-LocalSecret
docker compose up --build -d
```

Open the dashboard at `http://localhost:3000`, the backend at `http://localhost:8090`, and Adminer at `http://localhost:8081`. The Compose backend uses the `linux` Spring profile and runs database migrations on startup. The Windows worker is not started by Compose. `docker compose down` keeps the named database volume; do not use `-v` if you need to preserve local database data.

For a Windows-hosted backend development profile, see `backend/README.md` and `docs/guides/BACKEND_BEGINNER_GUIDE.md`. For the simulator implementation, see `backend/src/main/java/com/endpointposture/sim/SimulatedAgentRunner.java`. Do not place real secrets in application YAML, shell history, Terraform examples, or Git.

## Configuration

| Variable | Purpose |
| --- | --- |
| `DB_URL`, `DB_USERNAME`, `DB_PASSWORD` | PostgreSQL JDBC connection and application credentials. Compose uses service host `postgres`. |
| `JWT_SECRET` | Signing key for dashboard tokens; use a random value with at least 256 bits of entropy. |
| `SEED_ADMIN_USER`, `SEED_ADMIN_PASSWORD` | Initial admin seed; use an environment-specific password and rotate after setup. |
| `POSTURE_API_KEY` | Agent ingestion credential. Worker keys are enrolled and rotated individually through the admin API. |
| `EP_BACKEND_URL` | Backend origin for the separately run Windows worker. Non-loopback origins require HTTPS. |
| `EP_POWERSHELL_EXECUTION_ENABLED` | Explicit opt-in for PowerShell collection. Keep `false` until endpoint permissions, credential provisioning, and test acceptance are complete. |
| `ISE_BASE_URL`, `ISE_USERNAME`, `ISE_PASSWORD` | Reserved for future or separately authorized ISE integration testing. These settings do not mean a live ISE connection is active. |
| `BACKEND_URL` | Frontend Docker build argument for Next.js API rewrites; Compose sets `http://backend:8090` on its private network. |

## Verification commands

Run the backend tests with Docker available because PostgreSQL Testcontainers are part of the suite:

```powershell
# Backend
cd backend
mvn -B clean verify "-Duser.timezone=UTC"

# Frontend
cd ..\frontend
npm ci
npm run lint
npm run typecheck
npm test
npm run build

# Windows worker runtime
cd ..\worker-runtime
mvn -B clean verify "-Duser.timezone=UTC"

# Infrastructure validation is maintained in the standalone repository:
# https://github.com/devbhargav10/Endpoint-Posture-Terraform
```

GitHub Actions in this repository runs backend, Windows worker, frontend, API contract integration, and Docker image build checks. Terraform formatting, validation, and security scans run in the standalone [Endpoint-Posture-Terraform](https://github.com/devbhargav10/Endpoint-Posture-Terraform) repository. These workflows do not publish application images or deploy AWS resources. Check [Backend release readiness](docs/guides/BACKEND_RELEASE_READINESS.md) for the latest test evidence and environment-specific failures. A successful package build is not the same as a green full test suite or live acceptance.

## Future ISE and AWS work

Live Cisco ISE connectivity and AWS deployment are intentionally deferred while the application remains in the test phase. The separate [Endpoint-Posture-Terraform](https://github.com/devbhargav10/Endpoint-Posture-Terraform) repository documents the proposed Sydney (`ap-southeast-2`) infrastructure direction.

The repository contains deployment and production-readiness documentation for future use. Treat those documents as design and preparation material, not authorization to deploy. Do not run Terraform apply or the manual AWS deployment workflow until the project is explicitly moved out of the test phase and the required security, network, credential, backup, monitoring, and approval controls have been accepted.

## Documentation

- `docs/guides/BACKEND_BEGINNER_GUIDE.md` — API/backend setup and behavior.
- `docs/guides/DATABASE_BEGINNER_GUIDE.md` — schema and migrations.
- `docs/guides/FRONTEND_BEGINNER_GUIDE.md` — dashboard setup and frontend structure.
- `docs/guides/PROJECT_ARCHITECTURE.md` — system components and trust boundaries.
- `docs/guides/BACKEND_RELEASE_READINESS.md` — test evidence, limitations, and acceptance gates.
- `deploy/WORKER-DEPLOYMENT.md` — Windows service staging, identity, ACL, DPAPI, and acceptance.
- `deploy/AWS-ECS-DEPLOYMENT.md` — protected manual deployment reference for a future approved deployment.
- `docs/test-phase-setup.md` — local application and PostgreSQL setup.
- `docs/simulator-guide.md` — synthetic simulator workflow and evidence limits.
- `docs/aws-deployment/README.md` — source-of-truth, deployment prerequisites and worker boundary.
- `docs/handoffs/` — historical PR6/PR6.7 agent handoff notes.
