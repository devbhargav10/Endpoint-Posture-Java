// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import EndpointDetailPage from "./page";

const mocks = vi.hoisted(() => ({ id: "endpoint-a", api: {} as Record<string, ReturnType<typeof vi.fn>> }));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: mocks.id }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: unknown; [key: string]: unknown }) => <a href={href} {...props}>{children as never}</a> }));
vi.mock("@/lib/permissions", () => ({ can: () => false, DENIED_HINT: "Denied" }));
vi.mock("@/components/endpoints/SecurityIndicatorsTab", () => ({ SecurityIndicatorsTab: () => <div>Security indicators</div> }));
vi.mock("@/components/dashboard/TrendChart", () => ({ TrendChart: () => <div /> }));
vi.mock("@/components/ui/ConfirmDialog", () => ({ ConfirmDialog: () => null }));
vi.mock("@/components/ui/ConnectionDot", () => ({ ConnectionDot: () => null }));

const emptyPage = { items: [], total: 0, page: 0, size: 25 };
const endpoint = (id: string) => ({ id, hostname: id, macAddress: "00:11:22:33:44:55", ipAddress: null, osName: null, osVersion: null, connected: false, lastSeenAt: "" });

beforeEach(() => {
  for (const key of ["getEndpoint", "latestPostureOrNull", "latestHardwareOrNull", "listJobsForEndpoint", "auditActions", "latestDiagnosticOrNull", "latestSecurityOrNull", "postureHistoryPage", "hardwareHistoryPage", "sessionsHistoryPage", "diagnosticsHistoryPage", "securityIndicatorsHistoryPage"]) mocks.api[key] = vi.fn();
  mocks.api.getEndpoint.mockImplementation((id: string) => Promise.resolve(endpoint(id)));
  for (const key of Object.keys(mocks.api).filter((key) => key !== "getEndpoint")) {
    mocks.api[key].mockResolvedValue(key.endsWith("Page") ? emptyPage : key.startsWith("latest") ? null : []);
  }
  mocks.id = "endpoint-a";
});
vi.mock("@/lib/api", () => ({ api: new Proxy({}, { get: (_target, key: string) => mocks.api[key] }) }));
afterEach(cleanup);

describe("endpoint detail history paging", () => {
  it("distinguishes a backend load error from a missing endpoint and lets the user retry", async () => {
    mocks.api.getEndpoint.mockRejectedValueOnce(new Error("Backend unavailable"));
    render(<EndpointDetailPage />);

    expect(await screen.findByText("Endpoint Data Unavailable")).toBeTruthy();
    expect(screen.getByText("Backend unavailable")).toBeTruthy();
    expect(screen.queryByText("Endpoint Not Found")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("endpoint-a")).toBeTruthy();
  });

  it("shows the not-found state only for an API 404", async () => {
    mocks.api.getEndpoint.mockRejectedValueOnce(Object.assign(new Error("Not found"), { status: 404 }));
    render(<EndpointDetailPage />);

    expect(await screen.findByText("Endpoint Not Found")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("navigates history pages and shows an empty result state", async () => {
    mocks.api.sessionsHistoryPage.mockImplementation((_id: string, page: number) => Promise.resolve(page === 0
      ? { items: [{ id: "session-a", eventType: "CONNECTED", eventAt: "2026-11-01T00:00:00Z", ipAddress: null }], total: 26, page, size: 25 }
      : { items: [], total: 26, page, size: 25 }));
    render(<EndpointDetailPage />);
    await screen.findByText("endpoint-a");
    fireEvent.click(screen.getByRole("button", { name: /Sessions/ }));
    await screen.findByText("Connected");
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(mocks.api.sessionsHistoryPage).toHaveBeenLastCalledWith("endpoint-a", 1));
    await screen.findByText("No connect or disconnect events recorded for this device yet.");
  });

  it("resets pages and ignores prior endpoint history responses after navigation", async () => {
    const stale = new Promise((resolve) => setTimeout(() => resolve({ items: [{ id: "stale", eventType: "CONNECTED", eventAt: "2026-11-01T00:00:00Z" }], total: 1, page: 0, size: 25 }), 30));
    mocks.api.sessionsHistoryPage.mockImplementation((id: string) => id === "endpoint-a" ? stale : Promise.resolve(emptyPage));
    const view = render(<EndpointDetailPage />);
    mocks.id = "endpoint-b";
    view.rerender(<EndpointDetailPage />);
    await waitFor(() => expect(mocks.api.sessionsHistoryPage).toHaveBeenLastCalledWith("endpoint-b", 0));
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(screen.getByText("endpoint-b")).toBeTruthy();
    expect(screen.queryByText("Connected")).toBeNull();
  });
});
