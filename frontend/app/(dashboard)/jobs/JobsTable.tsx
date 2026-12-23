"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink, Search } from "lucide-react";
import { api, DEFAULT_PAGE_SIZE, JobResponse, MAX_PAGE_SIZE, PageResponse } from "@/lib/api";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ExportCsvButton, PaginationBar } from "@/components/ui/PaginationBar";
import { Column } from "@/components/ui/DataTable";
import { datedFilename, downloadCsv } from "@/lib/csv";
import { usePolling } from "@/lib/usePolling";

const JOB_LABELS: Record<string, string> = {
  POSTURE_CHECK: "Posture Check",
  HARDWARE_CHECK: "Hardware Health",
  DIAGNOSTIC_CHECK: "Diagnostics",
  SECURITY_CHECK: "Security Scan",
};

const time = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "-";

const columns: Column<JobResponse>[] = [
  {
    key: "macAddress",
    header: "Target Device MAC",
    className: "font-mono font-medium text-ink",
    render: (job) => (
      <Link href={`/endpoints/${job.endpointId}`} className="text-accent hover:underline">
        {job.macAddress}
      </Link>
    ),
    csv: (job) => job.macAddress,
  },
  {
    key: "jobType",
    header: "Job Type",
    className: "font-semibold text-ink",
    render: (job) => JOB_LABELS[job.jobType] ?? job.jobType,
    csv: (job) => job.jobType,
  },
  {
    key: "status",
    header: "Status",
    render: (job) => <StatusBadge value={job.status} />,
    csv: (job) => job.status,
  },
  {
    key: "attempts",
    header: "Attempts",
    className: "font-mono text-muted",
    render: (job) => `${job.attemptCount} / ${job.maxAttempts}`,
    csv: (job) => `${job.attemptCount}/${job.maxAttempts}`,
  },
  {
    key: "errorMessage",
    header: "Error / Failure Detail",
    className: "max-w-xs truncate text-bad",
    render: (job) =>
      job.errorMessage ? (
        <span title={job.errorMessage}>{job.errorMessage}</span>
      ) : (
        <span className="font-normal text-muted">-</span>
      ),
    csv: (job) => job.errorMessage,
  },
  {
    key: "createdAt",
    header: "Enqueued",
    className: "text-muted",
    render: (job) => time(job.createdAt),
    csv: (job) => job.createdAt,
  },
  {
    key: "completedAt",
    header: "Finished",
    className: "text-muted",
    render: (job) => time(job.completedAt),
    csv: (job) => job.completedAt,
  },
  {
    key: "inspect",
    header: "Inspect",
    headerClassName: "text-right",
    className: "text-right",
    exportable: false,
    render: (job) => (
      <Link
        href={`/endpoints/${job.endpointId}`}
        className="inline-flex items-center gap-1 rounded border border-border bg-panel px-2 py-1 text-[11px] text-muted transition hover:text-accent"
      >
        <span>Device</span>
        <ExternalLink size={10} />
      </Link>
    ),
  },
];

export function JobsTable({ autoRefresh, refreshVersion }: { autoRefresh: boolean; refreshVersion: number }) {
  const [jobs, setJobs] = useState<JobResponse[] | null>(null);
  const [pageResult, setPageResult] = useState<PageResponse<JobResponse> | null>(null);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadedPageKey, setLoadedPageKey] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const sequence = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  const hasJobs = useRef(false);
  hasJobs.current = jobs !== null;

  const query = q.trim();
  const filtersActive = Boolean(query || statusFilter !== "ALL" || typeFilter !== "ALL");
  const queryKey = `${page}|${pageSize}|${statusFilter}|${typeFilter}|${query.toLowerCase()}`;
  const dataReady = loadedPageKey === queryKey;

  const begin = useCallback((poll: boolean) => {
    if (poll && inFlight.current) return null;
    controller.current?.abort();
    const abortController = new AbortController();
    controller.current = abortController;
    inFlight.current = true;
    const id = ++sequence.current;
    setLoading((current) => !hasJobs.current || current);
    setError(null);
    return { abortController, id };
  }, []);

  const finish = useCallback((id: number) => {
    if (sequence.current === id) {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  const loadServerPage = useCallback(
    async (requestedPage: number, requestedSize: number, poll = false) => {
      const request = begin(poll);
      if (!request) return;
      try {
        const result = await api.jobsPage(requestedPage, requestedSize, request.abortController.signal, {
          status: statusFilter,
          jobType: typeFilter,
          q: query,
        });
        if (sequence.current !== request.id) return;
        const safeSize = Math.min(MAX_PAGE_SIZE, Math.max(1, result.size));
        const lastPage = Math.max(0, Math.ceil(result.total / safeSize) - 1);
        if (result.page > lastPage) {
          setPage(lastPage);
          return;
        }
        setJobs(result.items);
        setPageResult({ ...result, size: safeSize });
        setLoadedPageKey(`${result.page}|${safeSize}|${statusFilter}|${typeFilter}|${query.toLowerCase()}`);
        setPage((current) => (current === result.page ? current : result.page));
        setPageSize((current) => (current === safeSize ? current : safeSize));
        setError(null);
      } catch (caught) {
        if (sequence.current === request.id && !request.abortController.signal.aborted) {
          setError(caught instanceof Error ? caught.message : "Could not load jobs.");
        }
      } finally {
        finish(request.id);
      }
    },
    [begin, finish, query, statusFilter, typeFilter]
  );

  useEffect(() => {
    void loadServerPage(page, pageSize);
  }, [page, pageSize, loadServerPage, refreshVersion]);

  const pollJobs = useCallback(() => {
    void loadServerPage(page, pageSize, true);
  }, [loadServerPage, page, pageSize]);

  usePolling(pollJobs, 4000, autoRefresh);
  useEffect(
    () => () => {
      sequence.current += 1;
      controller.current?.abort();
    },
    []
  );

  const total = dataReady ? (pageResult?.total ?? 0) : 0;
  const currentSize = pageResult?.size ?? pageSize;
  const pageCount = Math.max(1, Math.ceil(total / currentSize));
  const currentPage = pageResult?.page ?? page;
  const visibleJobs = dataReady ? (jobs ?? []) : [];
  const from = total === 0 ? 0 : currentPage * currentSize + 1;
  const to = Math.min(total, (currentPage + 1) * currentSize);

  function exportCurrentPage() {
    const exportColumns = columns.filter((column) => column.exportable !== false);
    downloadCsv(
      datedFilename("jobs"),
      exportColumns.map((column) => column.header),
      visibleJobs.map((job) =>
        exportColumns.map((column) => {
          if (column.csv) return column.csv(job);
          const value = (job as unknown as Record<string, unknown>)[column.key];
          return value === null || value === undefined ? "" : String(value);
        })
      )
    );
  }

  return (
    <>
      <div className="panel flex flex-col justify-between gap-3 p-3 sm:flex-row sm:items-center">
        <div className="relative max-w-md flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
            size={14}
          />
          <label className="sr-only" htmlFor="jobs-search">
            Search jobs by MAC, job type, or error
          </label>
          <input
            id="jobs-search"
            type="text"
            value={q}
            onChange={(event) => {
              setQ(event.target.value);
              setPage(0);
            }}
            placeholder="Search by MAC, job type, or error..."
            className="w-full rounded-lg border border-border bg-base py-1.5 pl-9 pr-3 text-xs text-ink outline-none placeholder:text-muted focus:border-accent"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="jobs-status-filter">
            Filter jobs by status
          </label>
          <select
            id="jobs-status-filter"
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value);
              setPage(0);
            }}
            className="rounded-lg border border-border bg-panel px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
          >
            <option value="ALL">All Statuses</option>
            <option value="RUNNING">Running</option>
            <option value="QUEUED">Queued</option>
            <option value="COMPLETE">Complete</option>
            <option value="FAILED">Failed</option>
          </select>
          <label className="sr-only" htmlFor="jobs-type-filter">
            Filter jobs by type
          </label>
          <select
            id="jobs-type-filter"
            value={typeFilter}
            onChange={(event) => {
              setTypeFilter(event.target.value);
              setPage(0);
            }}
            className="rounded-lg border border-border bg-panel px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
          >
            <option value="ALL">All Job Types</option>
            <option value="POSTURE_CHECK">Posture Checks</option>
            <option value="HARDWARE_CHECK">Hardware Checks</option>
            <option value="DIAGNOSTIC_CHECK">Diagnostics</option>
            <option value="SECURITY_CHECK">Security Scans</option>
          </select>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-lg border border-bad/30 bg-bad/10 px-4 py-2 text-xs text-bad"
        >
          <span>{error}</span>
          <button type="button" onClick={pollJobs} className="underline">
            Retry
          </button>
        </div>
      )}

      <div className="panel overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-border/60 px-4 py-2.5">
          <div className="text-xs text-muted" aria-live="polite">
            {pageResult && dataReady
              ? `${total} matching job${total === 1 ? "" : "s"}`
              : ""}
          </div>
          <ExportCsvButton
            onClick={exportCurrentPage}
            disabled={jobs === null || !dataReady || visibleJobs.length === 0}
            label="Export page CSV"
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs" style={{ minWidth: 860 }}>
            <thead>
              <tr className="border-b border-border bg-panel2/40 text-[11px] font-semibold text-muted">
                {columns.map((column) => (
                  <th key={column.key} className={`px-4 py-3 ${column.headerClassName ?? ""}`}>
                    {column.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {(jobs === null || !dataReady) && (
                <tr>
                  <td colSpan={columns.length} className="py-12 text-center text-muted">
                    {error && !dataReady
                      ? "Could not load this filter."
                      : loading || !dataReady
                        ? "Loading job queue..."
                        : "Job queue unavailable."}
                  </td>
                </tr>
              )}
              {jobs !== null && dataReady && visibleJobs.length === 0 && (
                <tr>
                  <td colSpan={columns.length} className="py-12 text-center text-muted">
                    {filtersActive ? "No jobs matching your filter." : "No jobs have been recorded yet."}
                  </td>
                </tr>
              )}
              {dataReady &&
                visibleJobs.map((job) => (
                  <tr key={job.id} className="transition hover:bg-ink/[0.02]">
                    {columns.map((column) => (
                      <td key={column.key} className={`px-4 py-3 ${column.className ?? ""}`}>
                        {column.render
                          ? column.render(job)
                          : String((job as unknown as Record<string, unknown>)[column.key] ?? "-")}
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        {jobs !== null && dataReady && (
          <PaginationBar
            page={currentPage + 1}
            pageCount={pageCount}
            pageSize={currentSize}
            total={total}
            from={from}
            to={to}
            setPage={(next) => setPage(Math.min(pageCount - 1, Math.max(0, next - 1)))}
            setPageSize={(next) => {
              setPageSize(Math.min(MAX_PAGE_SIZE, Math.max(1, next)));
              setPage(0);
            }}
          />
        )}
      </div>
    </>
  );
}
