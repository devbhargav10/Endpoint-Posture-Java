import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, request } from "./api";

afterEach(() => vi.unstubAllGlobals());

describe("central API request handling", () => {
  it("parses successful JSON responses and sets standard headers", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(request<{ ok: boolean }>("/api/example")).resolves.toEqual({ ok: true });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get("Accept")).toBe("application/json");
  });

  it("retains server error status and message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response('{"message":"Forbidden by policy"}', { status: 403 }))
    );
    await expect(request("/api/forbidden")).rejects.toMatchObject({
      name: "ApiError",
      status: 403,
      message: "Forbidden by policy",
    });
  });

  it("returns null for an empty successful response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(request("/api/empty")).resolves.toBeNull();
  });

  it("does not set JSON content type on multipart requests", async () => {
    const form = new FormData();
    form.append("field", "value");
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await request("/api/upload", { method: "POST", body: form });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).has("Content-Type")).toBe(false);
  });

  it("uses a safe connection error for network failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("socket detail")));
    await expect(request("/api/offline")).rejects.toBeInstanceOf(ApiError);
    await expect(request("/api/offline")).rejects.toMatchObject({ status: 0 });
  });
});

describe("jobs server pagination API", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("requests a zero-based page and returns the backend page metadata", async () => {
    const page = { items: [], total: 51, page: 1, size: 25 };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(page), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.jobsPage(1, 25)).resolves.toEqual(page);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/jobs/page?page=1&size=25");
  });

  it("uses defaults and clamps page and size to the backend bounds", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() => new Response('{"items":[],"total":0,"page":0,"size":200}', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await api.jobsPage();
    await api.jobsPage(-4, 500);
    await api.jobsPage(2.9, 0);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/v1/jobs/page?page=0&size=25",
      "/api/v1/jobs/page?page=0&size=200",
      "/api/v1/jobs/page?page=2&size=1",
    ]);
  });

  it("sends optional filters with the requested database page", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"items":[],"total":0,"page":0,"size":25}', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await api.jobsPage(0, 25, undefined, { status: "FAILED", jobType: "POSTURE_CHECK", q: " aa:bb " });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/v1/jobs/page?page=0&size=25&status=FAILED&jobType=POSTURE_CHECK&q=aa%3Abb"
    );
  });
});

describe("worker administration API", () => {
  it("lists workers and sends only enrollment metadata when an admin requests a token", async () => {
    const workers = [{ id: "worker-1", name: "host-01", status: "ACTIVE" }];
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(workers), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        token: "ept_once",
        workerName: "host-02",
        shard: "lab",
        expiresAt: "2026-12-23T01:00:00Z",
      }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.workers()).resolves.toEqual(workers);
    await expect(api.createWorkerEnrollmentToken("host-02", "lab", 30)).resolves.toMatchObject({
      workerName: "host-02",
      token: "ept_once",
    });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/admin/workers");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/v1/admin/workers/enrollment-tokens");
    expect(JSON.parse((fetchMock.mock.calls[1]?.[1] as RequestInit).body as string)).toEqual({
      workerName: "host-02",
      shard: "lab",
      ttlMinutes: 30,
    });
  });

  it("revokes by encoded worker id and accepts the empty response", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.revokeWorker("worker/id")).resolves.toBeNull();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/admin/workers/worker%2Fid/revoke");
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).method).toBe("POST");
  });
});
