import { describe, expect, it } from "vitest";
import { toCsv } from "@/lib/csv";
import { HARDWARE_EXPORT_HEADERS, hardwareExportRows } from "@/lib/hardwareCsv";
import type { HardwareListItem } from "@/lib/api";

const report = (overrides: Partial<HardwareListItem> = {}): HardwareListItem => ({
  endpointId: "endpoint-1",
  hostname: "SIM-001",
  macAddress: "02:00:00:00:00:01",
  state: "OK",
  manufacturer: "SimCorp",
  model: "Sim Laptop",
  cpuScore: 92,
  memoryScore: 88,
  storageScore: 85,
  batteryScore: null,
  overallScore: 88,
  overallBand: "HEALTHY",
  collectedAt: "2026-12-28T10:00:00Z",
  lastAttemptFailedAt: null,
  lastAttemptError: null,
  recommendationCount: 0,
  ...overrides,
});

describe("hardware CSV export", () => {
  it("exports the fleet fields and preserves nullable measurements", () => {
    const rows = hardwareExportRows([report()]);
    expect(HARDWARE_EXPORT_HEADERS).toContain("Recommendation Count");
    expect(HARDWARE_EXPORT_HEADERS).toContain("Last Collection Timestamp (UTC)");
    expect(rows).toEqual([[
      "endpoint-1", "SIM-001", "02:00:00:00:00:01", "OK", "SimCorp", "Sim Laptop",
      92, 88, 85, null, 88, "HEALTHY", 0, "2026-12-28T10:00:00Z", null, null,
    ]]);
  });

  it("keeps agent-controlled text safe when serialized for spreadsheets", () => {
    const rows = hardwareExportRows([report({ hostname: "=HYPERLINK(\"https://bad.example\")" })]);
    expect(toCsv(HARDWARE_EXPORT_HEADERS, rows)).toContain("'=HYPERLINK");
  });

  it("exports failed and never-collected states without inventing scores", () => {
    const rows = hardwareExportRows([
      report({ state: "FAILED", overallScore: null, overallBand: null, lastAttemptError: "Access denied" }),
      report({ endpointId: "endpoint-2", state: "NO_REPORT", overallScore: null, overallBand: null, collectedAt: null }),
    ]);
    expect(rows[0][3]).toBe("FAILED");
    expect(rows[0][10]).toBeNull();
    expect(rows[0][14]).toBe("2026-12-28T10:00:00Z");
    expect(rows[1][3]).toBe("NO_REPORT");
    expect(rows[1][13]).toBeNull();
  });
});
