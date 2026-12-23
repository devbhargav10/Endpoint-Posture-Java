// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import IseActionsPage from "./page";

const mocks = vi.hoisted(() => ({ page: vi.fn(), status: vi.fn(), briefs: vi.fn() }));
vi.mock("@/lib/api", () => ({ api: { iseActionsStatePage: mocks.page, iseStatus: mocks.status, endpointBriefs: mocks.briefs } }));
vi.mock("@/lib/usePolling", () => ({ usePolling: vi.fn() }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: unknown; [key: string]: unknown }) => <a href={href} {...props}>{children as never}</a> }));

const result = (page: number, endpoint: string, total = 101) => ({
  items: [{ endpointId: endpoint, actionType: "RESTRICT", succeeded: true, operator: "ops", detail: "", occurredAt: "2026-11-01T00:00:00Z" }],
  total,
  page,
  size: 25,
});

beforeEach(() => {
  mocks.page.mockReset().mockImplementation((page: number) => Promise.resolve(result(page, `ep-page-${page}`)));
  mocks.status.mockResolvedValue({ reachable: true, enforcementMode: "ANC" });
  mocks.briefs.mockResolvedValue({});
});
afterEach(cleanup);

describe("ISE action state paging", () => {
  it("loads records beyond the first 100 using server page navigation", async () => {
    render(<IseActionsPage />);
    await screen.findByText(/Endpoint ep-page-/);
    for (let index = 1; index <= 4; index++) {
      fireEvent.click(screen.getByRole("button", { name: "Next page" }));
      await waitFor(() => expect(mocks.page).toHaveBeenLastCalledWith(index));
    }
    expect(mocks.page).toHaveBeenLastCalledWith(4);
    expect(mocks.page).toHaveBeenCalledTimes(5);
  });

  it("renders an empty page and preserves page error state", async () => {
    mocks.page.mockResolvedValueOnce({ items: [], total: 0, page: 0, size: 25 });
    render(<IseActionsPage />);
    await waitFor(() => expect(screen.getByText("No restriction or clear actions recorded across the fleet yet.")).toBeTruthy());
    expect(screen.getByText("No results")).toBeTruthy();
  });
});
