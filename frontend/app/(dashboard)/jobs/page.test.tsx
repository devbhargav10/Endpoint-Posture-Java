// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JobsPage from "./page";

const mocks = vi.hoisted(() => ({
  systemHealth: vi.fn(),
  endpointsPage: vi.fn(),
  enqueueJob: vi.fn(),
  can: vi.fn(),
}));
vi.mock("@/lib/api", () => ({
  api: {
    systemHealth: mocks.systemHealth,
    endpointsPage: mocks.endpointsPage,
    enqueueJob: mocks.enqueueJob,
  },
}));
vi.mock("@/lib/permissions", () => ({ can: mocks.can }));
vi.mock("@/lib/usePolling", () => ({ usePolling: vi.fn() }));
vi.mock("./JobsTable", () => ({ JobsTable: () => <div data-testid="jobs-table" /> }));

beforeEach(() => {
  mocks.systemHealth.mockResolvedValue({ queue: { running: 1, queued: 2, complete: 3, failed: 4 } });
  mocks.endpointsPage.mockResolvedValue({
    items: [{ id: "ep-1", hostname: "host-one", macAddress: "00:11:22:33:44:55" }],
  });
  mocks.enqueueJob.mockResolvedValue({});
  mocks.can.mockReturnValue(true);
});
afterEach(() => cleanup());

describe("Jobs page enqueue access", () => {
  it("explains that simulator jobs are synthetic and Windows collection is a separate path", () => {
    render(<JobsPage />);

    expect(screen.getByText(/Simulator runs use synthetic reports/)).toBeTruthy();
    expect(screen.getByText(/Windows PowerShell collection is a separate path/)).toBeTruthy();
  });

  it("keeps enqueue available to permitted roles and submits the selected endpoint and job type", async () => {
    render(<JobsPage />);
    fireEvent.click(screen.getByRole("button", { name: "Enqueue Job" }));
    fireEvent.change(screen.getByPlaceholderText(/Search hostname, MAC or IP/), {
      target: { value: "host" },
    });
    await waitFor(() => expect(mocks.endpointsPage).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole("button", { name: /host-one/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "Enqueue Job" }).at(-1)!);
    await waitFor(() => expect(mocks.enqueueJob).toHaveBeenCalledWith("ep-1", "POSTURE_CHECK"));
  });

  it("hides enqueue for roles without the enqueue permission", () => {
    mocks.can.mockReturnValue(false);
    render(<JobsPage />);
    expect(screen.queryByRole("button", { name: "Enqueue Job" })).toBeNull();
  });
});
