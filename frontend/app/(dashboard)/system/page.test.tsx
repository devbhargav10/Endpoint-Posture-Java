// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SystemHealthPage from "./page";

const mocks = vi.hoisted(() => ({
  systemHealth: vi.fn(),
  workers: vi.fn(),
  createWorkerEnrollmentToken: vi.fn(),
  revokeWorker: vi.fn(),
  can: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  api: {
    systemHealth: mocks.systemHealth,
    workers: mocks.workers,
    createWorkerEnrollmentToken: mocks.createWorkerEnrollmentToken,
    revokeWorker: mocks.revokeWorker,
  },
}));
vi.mock("@/lib/permissions", () => ({ can: mocks.can }));
vi.mock("@/lib/usePolling", () => ({ usePolling: vi.fn() }));

const health = {
  status: "UP",
  checkedAt: "2026-12-23T00:00:00Z",
  database: { reachable: true, error: null },
  ise: { reachable: true, lastSuccessAt: "2026-12-23T00:00:00Z", lastError: null },
  queue: { queued: 0, running: 0, complete: 2, failed: 0, oldestQueuedAgeSeconds: null, failedLast24h: 0 },
  workers: { enabled: false, threads: 0, mode: "REMOTE_PENDING", remoteActive: 0, remoteStale: 0 },
  warnings: [],
};
const worker = {
  id: "worker-1",
  name: "windows-worker-01",
  shard: "default",
  enabled: true,
  createdAt: "2026-12-23T00:00:00Z",
  lastSeenAt: "2026-12-23T00:00:00Z",
  revokedAt: null,
  createdBy: "admin",
  status: "ACTIVE",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.systemHealth.mockResolvedValue(health);
  mocks.workers.mockResolvedValue([worker]);
  mocks.createWorkerEnrollmentToken.mockResolvedValue({
    token: "ept_demo-once",
    workerName: worker.name,
    shard: worker.shard,
    expiresAt: "2026-12-23T01:00:00Z",
  });
  mocks.revokeWorker.mockResolvedValue(undefined);
  mocks.can.mockReturnValue(true);
});
afterEach(() => cleanup());

describe("System Health worker management", () => {
  it("does not label simulator reachability as an active live ISE poll", async () => {
    render(<SystemHealthPage />);

    expect(await screen.findByText("Configured ISE session source")).toBeTruthy();
    expect(screen.getAllByText("Reachable")).toHaveLength(2);
    expect(screen.getByText(/Simulator sessions are synthetic; this does not confirm a live Cisco ISE connection/)).toBeTruthy();
    expect(screen.queryByText("Polling")).toBeNull();
  });

  it("issues and displays the single-use enrollment token only after the admin action", async () => {
    render(<SystemHealthPage />);
    expect(await screen.findByText("windows-worker-01")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Issue token/ }));

    const token = await screen.findByLabelText("Enrollment token");
    expect(token.textContent).toBe("ept_demo-once");
    expect(mocks.createWorkerEnrollmentToken).toHaveBeenCalledWith("windows-worker-01", "default", 60);
  });

  it("requires administrator confirmation and calls worker revocation", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<SystemHealthPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Revoke/ }));
    await waitFor(() => expect(mocks.revokeWorker).toHaveBeenCalledWith("worker-1"));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("windows-worker-01"));
    confirm.mockRestore();
  });

  it("does not request or expose worker controls to non-admin roles", async () => {
    mocks.can.mockReturnValue(false);
    render(<SystemHealthPage />);
    await screen.findByText("All systems operational");
    expect(screen.queryByRole("heading", { name: "Windows workers" })).toBeNull();
    expect(mocks.workers).not.toHaveBeenCalled();
  });
});
