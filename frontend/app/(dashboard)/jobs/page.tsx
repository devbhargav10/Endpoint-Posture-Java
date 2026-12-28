"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Clock, AlertTriangle, Plus, X } from "lucide-react";
import { api, JobType, EndpointListItem, SystemHealth } from "@/lib/api";
import { JobsTable } from "./JobsTable";
import { can } from "@/lib/permissions";
import { usePolling } from "@/lib/usePolling";

export default function JobsPage() {
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [pickQuery, setPickQuery] = useState("");
  const [pickResults, setPickResults] = useState<EndpointListItem[]>([]);
  const [picked, setPicked] = useState<EndpointListItem | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [queueStats, setQueueStats] = useState<SystemHealth["queue"] | null>(null);
  const queueRequestInFlight = useRef(false);

  // Enqueue Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedEndpointId, setSelectedEndpointId] = useState("");
  const [selectedJobType, setSelectedJobType] = useState<JobType>("POSTURE_CHECK");
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Queue totals come from system health so pagination does not undercount the fleet.
  const loadQueue = async () => {
    if (queueRequestInFlight.current) return;
    queueRequestInFlight.current = true;
    try {
      setQueueStats((await api.systemHealth()).queue);
    } catch {
      // keep the last known totals
    } finally {
      queueRequestInFlight.current = false;
    }
  };

  useEffect(() => {
    loadQueue();
  }, []);

  useEffect(() => {
    if (!modalOpen || picked) return;

    const t = setTimeout(() => {
      api
        .endpointsPage({ q: pickQuery, size: 8 })
        .then((r) => setPickResults(r.items))
        .catch(() => setPickResults([]));
    }, 250);

    return () => clearTimeout(t);
  }, [modalOpen, pickQuery, picked]);

  usePolling(loadQueue, 10000, autoRefresh);

  const stats = {
    running: queueStats?.running ?? 0,
    queued: queueStats?.queued ?? 0,
    completed: queueStats?.complete ?? 0,
    failed: queueStats?.failed ?? 0,
  };
  async function handleEnqueue(e: React.FormEvent) {
    e.preventDefault();

    if (!selectedEndpointId) {
      setModalError("Please select a target endpoint.");
      return;
    }

    setSubmitting(true);
    setModalError(null);

    try {
      await api.enqueueJob(selectedEndpointId, selectedJobType);
      setModalOpen(false);
      setActionNotice(`Successfully enqueued ${selectedJobType} job.`);
      setTimeout(() => setActionNotice(null), 4000);
      setRefreshVersion((version) => version + 1);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "Failed to enqueue job.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink">Assessment Job Queue</h1>
          <p className="mt-1 text-xs text-muted">
            Live queue handled by the configured runner. Simulator runs use synthetic reports; Windows PowerShell collection is a separate path.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => setAutoRefresh(!autoRefresh)}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              autoRefresh
                ? "border-accent/30 bg-accent/10 text-accent"
                : "border-border bg-panel text-muted hover:text-ink"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${autoRefresh ? "animate-pulse bg-accent" : "bg-muted"}`}
            />
            <span>{autoRefresh ? "Live 4s Sync" : "Sync Paused"}</span>
          </button>

          {can("enqueue") && (
            <button
              onClick={() => {
                setSelectedEndpointId("");
                setPickQuery("");
                setPicked(null);
                setModalOpen(true);
              }}
              className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-base transition hover:bg-accent/90"
            >
              <Plus size={13} />
              <span>Enqueue Job</span>
            </button>
          )}
        </div>
      </div>

      {actionNotice && (
        <div className="rounded-lg border border-accent/30 bg-accent/10 px-4 py-2 text-xs font-medium text-accent">
          {actionNotice}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="panel p-4">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Running Now</span>
            <div className="flex h-2 w-2 animate-ping rounded-full bg-accent" />
          </div>
          <div className="mt-2 text-2xl font-bold text-accent">{stats.running}</div>
          <div className="text-[11px] text-muted">Active agent runs</div>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Queued</span>
            <Clock size={16} className="text-muted" />
          </div>
          <div className="mt-2 text-2xl font-bold text-ink">{stats.queued}</div>
          <div className="text-[11px] text-muted">Awaiting claim</div>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Completed</span>
            <CheckCircle2 size={16} className="text-good" />
          </div>
          <div className="mt-2 text-2xl font-bold text-good">{stats.completed}</div>
          <div className="text-[11px] text-muted">Successful reports submitted</div>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Failed Runs</span>
            <AlertTriangle size={16} className="text-bad" />
          </div>
          <div className="mt-2 text-2xl font-bold text-bad">{stats.failed}</div>
          <div className="text-[11px] text-muted">CIM/WinRM timeouts & crashes</div>
        </div>
      </div>

      <JobsTable autoRefresh={autoRefresh} refreshVersion={refreshVersion} />
      {/* Enqueue Modal */}
      {modalOpen && (
        <div className="backdrop-blur-xs fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-panel p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-border/60 pb-3">
              <h2 className="text-sm font-bold text-ink">Enqueue Background Assessment Job</h2>
              <button onClick={() => setModalOpen(false)} className="text-muted hover:text-ink">
                <X size={16} />
              </button>
            </div>

            {modalError && (
              <div className="mt-3 rounded-lg border border-bad/30 bg-bad/10 p-2.5 text-xs text-bad">
                {modalError}
              </div>
            )}

            <form onSubmit={handleEnqueue} className="mt-4 space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Target Endpoint</label>

                <input
                  type="text"
                  value={pickQuery}
                  onChange={(e) => {
                    setPickQuery(e.target.value);
                    setPicked(null);
                    setSelectedEndpointId("");
                  }}
                  placeholder="Search hostname, MAC or IP…"
                  className="w-full rounded-lg border border-border bg-base px-3 py-2 text-xs text-ink outline-none focus:border-accent"
                />

                {!picked && pickResults.length > 0 && (
                  <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-border bg-base">
                    {pickResults.map((ep) => (
                      <button
                        type="button"
                        key={ep.id}
                        onClick={() => {
                          setPicked(ep);
                          setSelectedEndpointId(ep.id);
                          setPickQuery(ep.hostname ?? ep.macAddress);
                        }}
                        className="block w-full px-3 py-2 text-left text-xs text-ink hover:bg-ink/[0.04]"
                      >
                        {ep.hostname ?? "Unnamed"}{" "}
                        <span className="font-mono text-[10px] text-muted">{ep.macAddress}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Job Type</label>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedJobType("POSTURE_CHECK")}
                    className={`rounded-lg border p-3 text-left text-xs transition ${
                      selectedJobType === "POSTURE_CHECK"
                        ? "border-accent bg-accent/10 font-semibold text-accent"
                        : "border-border bg-base text-muted hover:text-ink"
                    }`}
                  >
                    <div className="font-bold">Posture Check</div>
                    <div className="text-[10px] text-muted">Firewall, Ports, Apps</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedJobType("HARDWARE_CHECK")}
                    className={`rounded-lg border p-3 text-left text-xs transition ${
                      selectedJobType === "HARDWARE_CHECK"
                        ? "border-accent bg-accent/10 font-semibold text-accent"
                        : "border-border bg-base text-muted hover:text-ink"
                    }`}
                  >
                    <div className="font-bold">Hardware Check</div>
                    <div className="text-[10px] text-muted">CPU, Disk, Battery</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedJobType("DIAGNOSTIC_CHECK")}
                    className={`rounded-lg border p-3 text-left text-xs transition ${
                      selectedJobType === "DIAGNOSTIC_CHECK"
                        ? "border-accent bg-accent/10 font-semibold text-accent"
                        : "border-border bg-base text-muted hover:text-ink"
                    }`}
                  >
                    <div className="font-bold">Diagnostics</div>
                    <div className="text-[10px] text-muted">Gateway, DNS, 443</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedJobType("SECURITY_CHECK")}
                    className={`rounded-lg border p-3 text-left text-xs transition ${
                      selectedJobType === "SECURITY_CHECK"
                        ? "border-accent bg-accent/10 font-semibold text-accent"
                        : "border-border bg-base text-muted hover:text-ink"
                    }`}
                  >
                    <div className="font-bold">Security Scan</div>
                    <div className="text-[10px] text-muted">Connections, fan-out</div>
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-border/60 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-border bg-panel px-3 py-1.5 text-xs font-medium text-ink hover:bg-ink/[0.04]"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={submitting}
                  className="flex items-center gap-1.5 rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-base hover:bg-accent/90 disabled:opacity-50"
                >
                  {submitting ? "Enqueueing…" : "Enqueue Job"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
