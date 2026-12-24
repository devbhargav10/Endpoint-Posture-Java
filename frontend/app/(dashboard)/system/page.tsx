"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, AlertTriangle, Database, KeyRound, Layers, RefreshCw, Radio, ShieldOff, Users } from "lucide-react";
import { api, SystemHealth, WorkerEnrollmentToken, WorkerView } from "@/lib/api";
import { can } from "@/lib/permissions";
import { usePolling } from "@/lib/usePolling";

const STATUS_STYLE: Record<SystemHealth["status"], { box: string; label: string }> = {
  UP: { box: "border-good/30 bg-good/10 text-good", label: "All systems operational" },
  DEGRADED: { box: "border-warn/30 bg-warn/10 text-warn", label: "Degraded" },
  DOWN: { box: "border-bad/30 bg-bad/10 text-bad", label: "Down" },
};

/** "45s", "12m", "3h 5m" from a number of seconds. */
function formatAge(secs: number | null): string {
  if (secs === null) return "none waiting";
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString() : "never");

function Tile({
  title,
  icon: Icon,
  ok,
  value,
  caption,
}: {
  title: string;
  icon: typeof Database;
  ok: boolean;
  value: string;
  caption?: string;
}) {
  return (
    <div className="panel p-4">
      <div className="flex items-center justify-between text-xs text-muted">
        <span>{title}</span>
        <Icon size={16} className={ok ? "text-good" : "text-bad"} />
      </div>
      <div className={`mt-2 text-lg font-bold ${ok ? "text-good" : "text-bad"}`}>{value}</div>
      {caption && <div className="mt-0.5 break-words text-[11px] text-muted">{caption}</div>}
    </div>
  );
}

export default function SystemHealthPage() {
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [loading, setLoading] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const [workers, setWorkers] = useState<WorkerView[] | null>(null);
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [workerBusy, setWorkerBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null);
  const [enrollment, setEnrollment] = useState<WorkerEnrollmentToken | null>(null);
  const [workerForm, setWorkerForm] = useState({ name: "windows-worker-01", shard: "default", ttl: "60" });
  const canManageWorkers = can("manageWorkers");

  const load = useCallback(async () => {
    setLoading(true);
    const healthRequest = api.systemHealth()
      .then((value) => { setHealth(value); setUnreachable(false); })
      .catch(() => setUnreachable(true)); // keep the last good snapshot on screen
    const workerRequest = canManageWorkers
      ? api.workers().then((value) => { setWorkers(value); setWorkerError(null); })
          .catch((e: unknown) => setWorkerError(e instanceof Error ? e.message : "Worker inventory unavailable"))
      : Promise.resolve();
    await Promise.all([healthRequest, workerRequest]);
    setLoading(false);
  }, [canManageWorkers]);

  useEffect(() => {
    load();
  }, [load]);

  usePolling(load, 10000);

  const s = health ? STATUS_STYLE[health.status] : null;

  async function issueEnrollment() {
    setNotice(null);
    setWorkerBusy(true);
    try {
      const result = await api.createWorkerEnrollmentToken(
        workerForm.name.trim(), workerForm.shard.trim(), Number(workerForm.ttl)
      );
      setEnrollment(result);
      setNotice({ text: "Single-use enrollment token created. It is shown only in this page session.", bad: false });
      setWorkers(await api.workers());
    } catch (e) {
      setNotice({ text: e instanceof Error ? e.message : "Could not issue worker enrollment token", bad: true });
    } finally {
      setWorkerBusy(false);
    }
  }

  async function revokeWorker(worker: WorkerView) {
    if (!window.confirm("Revoke worker \"" + worker.name + "\"? It will lose access immediately.")) return;
    setNotice(null);
    setWorkerBusy(true);
    try {
      await api.revokeWorker(worker.id);
      setNotice({ text: "Worker " + worker.name + " revoked.", bad: false });
      setWorkers(await api.workers());
      setEnrollment(null);
    } catch (e) {
      setNotice({ text: e instanceof Error ? e.message : "Could not revoke worker", bad: true });
    } finally {
      setWorkerBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink">System Health</h1>
          <p className="mt-1 text-xs text-muted">
            Database, configured ISE session source, job queue and workers. Simulator status is synthetic.
          </p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="flex items-center gap-1.5 rounded-lg border border-border bg-panel px-3 py-1.5 text-xs font-medium text-ink transition hover:border-accent/40 disabled:opacity-50"
        >
          <RefreshCw size={13} className={loading ? "animate-spin text-accent" : "text-muted"} />
          <span>Refresh</span>
        </button>
      </div>

      {unreachable && (
        <div className="rounded-lg border border-bad/30 bg-bad/10 p-3 text-xs text-bad">
          Can&apos;t reach the backend. {health ? "Showing the last snapshot." : "Check that it is running on port 8090."}
        </div>
      )}

      {!health && !unreachable && <div className="py-12 text-center text-xs text-muted">Loading system health…</div>}

      {health && s && (
        <>
          <div className={`rounded-xl border p-4 ${s.box}`}>
            <div className="flex items-center gap-2 text-sm font-bold">
              <Activity size={16} />
              <span>{s.label}</span>
              <span className="ml-auto text-[11px] font-normal opacity-80">
                Checked {new Date(health.checkedAt).toLocaleTimeString()}
              </span>
            </div>
            {health.warnings.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs">
                {health.warnings.map((w) => (
                  <li key={w} className="flex items-start gap-1.5">
                    <AlertTriangle size={12} className="mt-0.5 flex-shrink-0" />
                    <span>{w}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Tile
              title="Database"
              icon={Database}
              ok={health.database.reachable}
              value={health.database.reachable ? "Reachable" : "Unreachable"}
              caption={health.database.error ?? undefined}
            />
            <Tile
              title="Configured ISE session source"
              icon={Radio}
              ok={health.ise.reachable}
              value={health.ise.reachable ? "Reachable" : "Unreachable"}
              caption={
                health.ise.reachable
                  ? `Last success ${when(health.ise.lastSuccessAt)} · Simulator sessions are synthetic; this does not confirm a live Cisco ISE connection.`
                  : `${health.ise.lastError ?? "No detail"} (last success ${when(health.ise.lastSuccessAt)}). Simulator status is synthetic.`
              }
            />
            <Tile
              title="Worker pool"
              icon={Users}
              ok={health.workers.enabled || health.workers.mode === "REMOTE" || (health.workers.mode === "REMOTE_PENDING" && health.queue.queued === 0)}
              value={health.workers.enabled
                ? `${health.workers.threads} thread${health.workers.threads === 1 ? "" : "s"}`
                : health.workers.mode === "REMOTE"
                  ? `${health.workers.remoteActive ?? 0} remote active`
                  : health.workers.mode === "REMOTE_STALE"
                    ? "Remote workers stale"
                    : health.workers.mode === "REMOTE_PENDING" ? "Remote workers pending" : "Disabled"}
              caption={`${health.queue.running} running now${(health.workers.remoteStale ?? 0) > 0 ? ` · ${health.workers.remoteStale} stale` : ""}`}
            />
            <Tile
              title="Oldest queued job"
              icon={Layers}
              ok={(health.queue.oldestQueuedAgeSeconds ?? 0) <= 600}
              value={formatAge(health.queue.oldestQueuedAgeSeconds)}
              caption={`${health.queue.queued} queued in total`}
            />
          </div>

          <div className="panel p-5">
            <div className="mb-4 text-xs font-semibold uppercase tracking-wider text-muted">Job queue</div>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
              {[
                ["Queued", health.queue.queued, "text-ink"],
                ["Running", health.queue.running, "text-accent"],
                ["Complete", health.queue.complete, "text-good"],
                ["Failed (all time)", health.queue.failed, "text-bad"],
                ["Failed (24h)", health.queue.failedLast24h, health.queue.failedLast24h > 0 ? "text-bad" : "text-ink"],
              ].map(([label, value, color]) => (
                <div key={label as string} className="rounded-lg bg-base/60 p-3">
                  <div className="text-[11px] text-muted">{label}</div>
                  <div className={`mt-1 font-mono text-2xl font-bold ${color}`}>{value}</div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {canManageWorkers && (
        <section aria-labelledby="worker-management-title" className="panel space-y-4 p-5">
          <div>
            <h2 id="worker-management-title" className="flex items-center gap-2 text-sm font-bold text-ink">
              <Users size={15} className="text-accent" /> Windows workers
            </h2>
            <p className="mt-1 text-xs text-muted">
              Enrollment secrets are single-use. Worker keys are stored only by the worker and can be revoked here.
            </p>
          </div>

          {notice && (
            <div role={notice.bad ? "alert" : "status"}
              className={"rounded-lg border px-3 py-2 text-xs " + (notice.bad ? "border-bad/30 bg-bad/10 text-bad" : "border-good/30 bg-good/10 text-good")}>
              {notice.text}
            </div>
          )}

          {enrollment && (
            <div className="rounded-lg border border-warn/30 bg-warn/10 p-3">
              <div className="text-xs font-semibold text-ink">Enrollment token for {enrollment.workerName}</div>
              <code aria-label="Enrollment token" className="mt-2 block break-all rounded bg-base p-2 font-mono text-xs text-ink">
                {enrollment.token}
              </code>
              <p className="mt-2 text-[11px] text-muted">
                Expires {new Date(enrollment.expiresAt).toLocaleString()}. Copy it into the worker&apos;s secure interactive enrollment step; do not save it in service configuration or logs.
              </p>
              <button type="button" onClick={() => setEnrollment(null)}
                className="mt-2 rounded border border-border bg-panel px-2 py-1 text-[11px] text-muted hover:text-ink">
                Hide token
              </button>
            </div>
          )}

          <form className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_8rem_auto]" onSubmit={(e) => { e.preventDefault(); issueEnrollment(); }}>
            <label className="sr-only" htmlFor="worker-name">Worker name</label>
            <input id="worker-name" value={workerForm.name} onChange={(e) => setWorkerForm({ ...workerForm, name: e.target.value })}
              placeholder="Worker name" maxLength={63} required pattern="[A-Za-z0-9][A-Za-z0-9._-]{1,62}"
              className="rounded-lg border border-border bg-base px-3 py-2 text-xs text-ink outline-none focus:border-accent" />
            <label className="sr-only" htmlFor="worker-shard">Shard</label>
            <input id="worker-shard" value={workerForm.shard} onChange={(e) => setWorkerForm({ ...workerForm, shard: e.target.value })}
              placeholder="Shard" maxLength={63} required pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,62}"
              className="rounded-lg border border-border bg-base px-3 py-2 text-xs text-ink outline-none focus:border-accent" />
            <label className="sr-only" htmlFor="worker-ttl">Token lifetime in minutes</label>
            <input id="worker-ttl" type="number" min={1} max={1440} value={workerForm.ttl}
              onChange={(e) => setWorkerForm({ ...workerForm, ttl: e.target.value })}
              className="rounded-lg border border-border bg-base px-3 py-2 text-xs text-ink outline-none focus:border-accent" />
            <button type="submit" disabled={workerBusy}
              className="flex items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-base disabled:opacity-50">
              <KeyRound size={13} /> Issue token
            </button>
          </form>

          {workerError && <p role="alert" className="text-xs text-bad">{workerError}</p>}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead><tr className="border-b border-border bg-panel2/40 text-[11px] font-semibold text-muted">
                <th className="px-3 py-2">Worker</th><th className="px-3 py-2">Shard</th>
                <th className="px-3 py-2">Status</th><th className="px-3 py-2">Last heartbeat</th>
                <th className="px-3 py-2 text-right">Action</th>
              </tr></thead>
              <tbody className="divide-y divide-border/40">
                {workers === null && <tr><td colSpan={5} className="py-6 text-center text-muted">Loading worker inventory…</td></tr>}
                {workers?.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-muted">No workers enrolled.</td></tr>}
                {workers?.map((worker) => (
                  <tr key={worker.id}>
                    <td className="px-3 py-2 font-semibold text-ink">{worker.name}</td>
                    <td className="px-3 py-2 text-muted">{worker.shard}</td>
                    <td className={"px-3 py-2 font-medium " + (worker.status === "ACTIVE" ? "text-good" : worker.status === "STALE" ? "text-warn" : "text-muted")}>{worker.status}</td>
                    <td className="px-3 py-2 text-muted">{when(worker.lastSeenAt)}</td>
                    <td className="px-3 py-2 text-right">
                      {worker.enabled && <button type="button" disabled={workerBusy} onClick={() => revokeWorker(worker)}
                        className="rounded border border-bad/30 bg-bad/10 px-2 py-1 text-[11px] text-bad hover:bg-bad/20 disabled:opacity-50">
                        <ShieldOff size={11} className="mr-1 inline" />Revoke
                      </button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
