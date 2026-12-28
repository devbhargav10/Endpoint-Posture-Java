# Local Development Troubleshooting

This guide helps developers diagnose common setup and verification failures without weakening the platform's security boundaries.

## Start with a clean diagnostic pass

From the repository root, inspect the current checkout and tool versions before changing configuration:

```powershell
git status --short --branch
java -version
mvn -version
docker version
docker compose version
```

If Docker commands fail, confirm Docker Desktop is running and that the current terminal can access its engine. Do not interpret a missing Docker daemon as an application test failure.

## Docker Compose startup

Start the local stack:

```powershell
docker compose up --build -d
docker compose ps
docker compose logs --tail=100 backend postgres frontend
```

Common symptoms:

| Symptom | Checks |
| --- | --- |
| Backend cannot connect to PostgreSQL | Confirm the database container is healthy, Compose service hostname is `postgres`, and the configured credentials match. A container should not use `localhost` to reach another Compose service. |
| Backend exits during startup | Read backend logs for migration, datasource, missing environment variable, or port-binding errors before rebuilding images. |
| Dashboard cannot reach API | Confirm frontend and backend are running, the Compose API rewrite/build configuration points to the backend service, and browser requests use the expected local origin. |
| A port is already in use | Identify the process/container holding the port and stop or reconfigure that owner; avoid changing application ports blindly. |
| Data seems missing after restart | Compose uses a named database volume. Check the active Compose project and volume before considering any destructive reset. |

Use `docker compose down` to stop the stack while retaining its named data volume. **Do not use `docker compose down -v` unless you intentionally want to delete local database data.**

## Backend verification

Run backend checks from `backend/`:

```powershell
mvn -B clean verify "-Duser.timezone=UTC"
```

If integration tests fail:
1. Check that Docker is available for Testcontainers.
2. Read the first failing test and the root exception, not only the final Maven summary.
3. Distinguish infrastructure startup failures from assertion failures.
4. Re-run the targeted test after correcting the cause, then run the full verification suite.

Flyway migration validation is part of application startup and test verification. Do not edit an already-applied migration to repair a local database; add a new migration and use a disposable test database when validating schema changes.

## Frontend verification

From `frontend/`:

```powershell
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

Use the lockfile with `npm ci` for repeatable dependency installation. When a command fails, preserve its output and fix the earliest relevant diagnostic before running the full suite again.

## Windows worker boundary

The Windows worker is developed and verified separately from the Linux backend. A local Compose run does not install or start the Windows service.

- Use the documented worker-runtime verification command.
- Treat service installation, Windows Service Control Manager behavior, DPAPI recovery and restart handling as Windows acceptance checks.
- PowerShell collection remains disabled until the secure endpoint-credential delivery design is implemented and approved.
- Do not test by placing real endpoint credentials in source files, command history, logs, job payloads or sample configuration.

## Safe configuration practices

- Generate unique random secrets for local environments; never reuse production values.
- Keep secret values out of Git, screenshots, issue reports and copied terminal logs.
- Keep ISE TLS verification enabled. If certificate validation fails, inspect the approved CA chain and hostname configuration rather than disabling verification.
- Use synthetic endpoint and identity data in development.
- Do not run Terraform apply as part of application troubleshooting. Validate configuration first and use an explicitly approved environment for infrastructure changes.

## Report a reproducible issue

When opening an issue, include:
- Operating system and relevant tool versions.
- The command that failed and its exit code.
- The first actionable error message and a short sanitized log excerpt.
- Whether the failure is reproducible from a clean checkout.
- The expected result and actual result.

Remove tokens, passwords, private keys, internal hostnames and personally identifiable endpoint data before sharing logs.
