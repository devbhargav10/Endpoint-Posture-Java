// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JobResponse, PageResponse } from "@/lib/api";
import { JobsTable } from "./JobsTable";

const mocks = vi.hoisted(() => ({ jobsPage: vi.fn(), downloadCsv: vi.fn() }));
vi.mock("@/lib/api", () => ({ api: { jobsPage: mocks.jobsPage }, DEFAULT_PAGE_SIZE: 25, MAX_PAGE_SIZE: 200 }));
vi.mock("@/lib/csv", () => ({ datedFilename: (name: string) => name, downloadCsv: mocks.downloadCsv }));
vi.mock("@/lib/csv", () => ({ datedFilename: (name: string) => name, downloadCsv: mocks.downloadCsv }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: unknown }) => (
    <a href={href} {...props}>
      {children as never}
    </a>
  ),
}));

function job(
  id: string,
  status: JobResponse["status"] = "QUEUED",
  macAddress = `00:00:00:00:00:${id}`
): JobResponse {
  return {
    id,
    endpointId: `endpoint-${id}`,
    macAddress,
    jobType: "POSTURE_CHECK",
    status,
    priority: 10,
    attemptCount: 0,
    maxAttempts: 3,
    errorMessage: null,
    createdAt: "2026-01-01T00:00:00Z",
    startedAt: null,
    completedAt: null,
  };
}

function page(items: JobResponse[], total: number, currentPage = 0, size = 25): PageResponse<JobResponse> {
  return { items, total, page: currentPage, size };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  mocks.jobsPage.mockReset();
  mocks.downloadCsv.mockReset();
  mocks.jobsPage.mockResolvedValue(page([job("1")], 51));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("JobsTable server pagination", () => {
  it("loads the first zero-based 25-row page and uses backend totals", async () => {
    render(<JobsTable autoRefresh={false} refreshVersion={0} />);
    await waitFor(() => expect(mocks.jobsPage).toHaveBeenCalledWith(0, 25, expect.any(AbortSignal), { status: "ALL", jobType: "ALL", q: "" }));
    expect(await screen.findByText("51 matching jobs")).toBeTruthy();
    expect(document.body.textContent).toContain("Page 1 / 3");
  });

  it("moves next and previous and disables first and last page boundaries", async () => {
    mocks.jobsPage.mockImplementation(async (requestedPage: number, size: number) => {
      return page([job(String(requestedPage + 1))], 51, requestedPage, size);
    });
    render(<JobsTable autoRefresh={false} refreshVersion={0} />);
    await screen.findByText("51 matching jobs");
    expect(screen.getByRole("button", { name: "First page" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(mocks.jobsPage).toHaveBeenLastCalledWith(1, 25, expect.any(AbortSignal), { status: "ALL", jobType: "ALL", q: "" }));
    expect(document.body.textContent).toContain("Page 2 / 3");
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    await waitFor(() => expect(mocks.jobsPage).toHaveBeenLastCalledWith(0, 25, expect.any(AbortSignal), { status: "ALL", jobType: "ALL", q: "" }));
    fireEvent.click(screen.getByRole("button", { name: "Last page" }));
    await waitFor(() => expect(mocks.jobsPage).toHaveBeenLastCalledWith(2, 25, expect.any(AbortSignal), { status: "ALL", jobType: "ALL", q: "" }));
    expect(screen.getByRole("button", { name: "Next page" }).hasAttribute("disabled")).toBe(true);
  });

  it("changes page size and reconciles backend page and size metadata", async () => {
    mocks.jobsPage.mockResolvedValue(page([job("1")], 450, 1, 200));
    render(<JobsTable autoRefresh={false} refreshVersion={0} />);
    await screen.findByText("450 matching jobs");
    expect((screen.getByRole("combobox", { name: "Rows per page" }) as HTMLSelectElement).value).toBe("200");
    expect(document.body.textContent).toContain("Page 2 / 3");
    mocks.jobsPage.mockClear();
    mocks.jobsPage.mockResolvedValue(page([job("1")], 450, 0, 50));
    mocks.jobsPage.mockClear();
    mocks.jobsPage.mockResolvedValue(page([job("1")], 450, 0, 50));
    fireEvent.change(screen.getByRole("combobox", { name: "Rows per page" }), { target: { value: "50" } });
    await waitFor(() => expect(mocks.jobsPage).toHaveBeenLastCalledWith(0, 50, expect.any(AbortSignal), { status: "ALL", jobType: "ALL", q: "" }));
  });

  it("applies filters on the server, resets the page, and uses the filtered total", async () => {
    const failed = job("f", "FAILED", "AA:BB:CC:DD:EE:FF");
    mocks.jobsPage.mockImplementation(async (requestedPage: number, size: number, _signal: AbortSignal, filters: { status?: string }) =>
      filters.status === "FAILED"
        ? page([failed], 1, requestedPage, size)
        : page([job("1")], 201, requestedPage, size)
    );
    render(<JobsTable autoRefresh={false} refreshVersion={0} />);
    await screen.findByText("201 matching jobs");
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(mocks.jobsPage).toHaveBeenLastCalledWith(1, 25, expect.any(AbortSignal), { status: "ALL", jobType: "ALL", q: "" }));
    fireEvent.change(screen.getByLabelText("Filter jobs by status"), { target: { value: "FAILED" } });
    expect(await screen.findByText("1 matching job")).toBeTruthy();
    expect(screen.getByText("AA:BB:CC:DD:EE:FF")).toBeTruthy();
    expect(mocks.jobsPage).toHaveBeenLastCalledWith(0, 25, expect.any(AbortSignal), {
      status: "FAILED",
      jobType: "ALL",
      q: "",
    });
    expect(document.body.textContent).toContain("Page 1 / 1");
    expect(mocks.jobsPage).toHaveBeenCalledTimes(3);
  });

  it("shows an empty result without inventing a total", async () => {
    mocks.jobsPage.mockResolvedValue(page([], 0));
    render(<JobsTable autoRefresh={false} refreshVersion={0} />);
    expect(await screen.findByText("No jobs have been recorded yet.")).toBeTruthy();
    expect(screen.getByText("0 matching jobs")).toBeTruthy();
  });

  it("shows a retryable error and retries the current query", async () => {
    mocks.jobsPage.mockRejectedValueOnce(new Error("Backend unavailable"));
    mocks.jobsPage.mockResolvedValueOnce(page([job("2")], 1));
    render(<JobsTable autoRefresh={false} refreshVersion={0} />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("00:00:00:00:00:2")).toBeTruthy();
    expect(mocks.jobsPage).toHaveBeenCalledTimes(2);
  });

  it("does not let a stale response replace newer filtered results", async () => {
    const stale = deferred<PageResponse<JobResponse>>();
    mocks.jobsPage.mockImplementation((requestedPage: number, size: number, _signal: AbortSignal, filters: { q?: string }) =>
      filters.q === "posture" ? Promise.resolve(page([job("new")], 1, requestedPage, size)) : stale.promise
    );
    render(<JobsTable autoRefresh={false} refreshVersion={0} />);
    fireEvent.change(screen.getByLabelText("Search jobs by MAC, job type, or error"), {
      target: { value: "posture" },
    });
    expect(await screen.findByText("00:00:00:00:00:new")).toBeTruthy();
    await act(async () => {
      stale.resolve(page([job("old")], 1));
    });
    expect(screen.queryByText("00:00:00:00:00:old")).toBeNull();
  });

  it("labels CSV export as the current page only", async () => {
    render(<JobsTable autoRefresh={false} refreshVersion={0} />);
    await screen.findByText("51 matching jobs");
    fireEvent.click(screen.getByRole("button", { name: "Export page CSV" }));
    expect(mocks.downloadCsv.mock.calls[0]?.[2]).toHaveLength(1);
    expect(mocks.downloadCsv.mock.calls[0]?.[2]?.[0]?.[0]).toBe("00:00:00:00:00:1");
  });

  it("polls every four seconds only when enabled and skips an overlapping request", async () => {
    vi.useFakeTimers();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    const pending = deferred<PageResponse<JobResponse>>();
    mocks.jobsPage.mockResolvedValueOnce(page([job("1")], 1)).mockReturnValueOnce(pending.promise);
    render(<JobsTable autoRefresh={true} refreshVersion={0} />);
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(mocks.jobsPage).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(mocks.jobsPage).toHaveBeenCalledTimes(2);
    await act(async () => {
      pending.resolve(page([job("1")], 1));
    });
    cleanup();
  });
});
