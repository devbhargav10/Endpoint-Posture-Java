# Test-phase setup

This guide starts the application locally. Use the simulator for synthetic evidence. Real endpoint and worker acceptance is a separate gated activity; see [worker deployment acceptance](../deploy/WORKER-DEPLOYMENT.md). These are different evidence sources.

## Prerequisites

- JDK 21 and Maven.
- Node.js and npm compatible with the committed lockfile.
- Docker Desktop with Docker Compose, for local PostgreSQL.
- Windows PowerShell for the local backend/collector workflow.

Check versions before starting:

```powershell
java -version
mvn -version
node --version
npm --version
docker compose version
```

## Start PostgreSQL

From the repository root:

```powershell
docker compose up -d postgres
docker compose ps postgres
```

The Compose service maps PostgreSQL to `localhost:5434`, database `endpoint_posture`, user `ep_app`. The Compose password is a local development value in `docker-compose.yml`; do not reuse it outside this local stack.

## Start the backend

In a PowerShell terminal:

```powershell
cd backend
.\start-dev.ps1
```

The script is the repository's existing local launcher. Inspect its environment requirements before changing profiles or credentials. The backend listens on port `8090`; Flyway applies the migrations at startup.

## Start the frontend

In a second terminal:

```powershell
cd frontend
npm ci
npm run dev
```

Open `http://localhost:3000`. The Compose frontend service is optional; local `npm run dev` is the simpler development path.

## Run checks

```powershell
mvn -f backend/pom.xml test
mvn -f worker-runtime/pom.xml test
Push-Location frontend
npm run lint
npm run typecheck
npm test
npm run build
Pop-Location
```

Some backend tests use Testcontainers and require a functioning Docker daemon. Worker DPAPI, service, and real endpoint tests require Windows and suitable test setup. Report skipped or blocked checks distinctly.

## Stop local services

```powershell
docker compose down
```

This stops containers and preserves the named PostgreSQL volume. Removing persistent data requires a separate deliberate action.
