# Simulator demonstration

The simulator is the repeatable synthetic-data test path. It creates no proof of a real Windows endpoint inspection.

## Start

1. Start PostgreSQL and the backend using [test-phase setup](test-phase-setup.md).
2. Inspect `backend/start-sim.ps1` for the current profile options. Use the scale section below for the larger exercise and the seed SQL at `scripts/sim/seed_50k.sql`.
3. In `backend`, run:

   ```powershell
   .\start-sim.ps1
   ```

4. Open the dashboard at `http://localhost:3000` and inspect simulator-created jobs and evidence.

The 50,000-endpoint scale exercise is a separate performance test with database sizing and duration requirements; do not treat historic measurements as current validation without rerunning it on the current revision.

## Demonstration checks

- Confirm the displayed records are marked or understood as simulated.
- Follow a job through queued/running/completed state and inspect its resulting evidence.
- Restart the simulator only after reviewing its seed/reset behavior; avoid reusing a database with valuable local evidence.
- Do not infer Windows connectivity, real collection, ISE connectivity, or AWS readiness from simulator output.

## Scale exercise and historical measurements

The simulator profile also has a separate 50,000-endpoint scale exercise. Use a dedicated `endpoint_posture_sim` database so the normal development/test database is preserved. Create it as the local PostgreSQL owner, then let the current application apply Flyway migrations by starting it with the database URL pointed at that database. For example:

```sql
CREATE DATABASE endpoint_posture_sim WITH OWNER ep_app;
```

Seed with:

```powershell
psql -h localhost -p 5434 -U ep_app -d endpoint_posture_sim -f scripts/sim/seed_50k.sql
```

The scale process is: start the application against the dedicated database once to apply the current Flyway migrations, run the seed command, then start `backend\start-sim.ps1`. The profile reports session/job throughput, queue depth by type/status, database size/row counts, and dashboard/query latencies. The original run targeted up to 20,000 synthetic sessions across 50,000 endpoint rows.

The old `scripts/sim/README.md` recorded **pre-S12** observations: approximately 115 completed jobs/minute with 40 workers, dashboard summary/trend around 20–60 ms, and Hikari stalls before keepalive/timeout changes. Those numbers are historical observations, not current results or guarantees. Rerun on the current revision and record environment, duration, database size, and results before making performance claims. The former <150 ms search figure was a target, not proof of a current run.
