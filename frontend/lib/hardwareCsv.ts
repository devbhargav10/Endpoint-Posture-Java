import type { HardwareListItem } from "@/lib/api";
import type { CsvValue } from "@/lib/csv";

export const HARDWARE_EXPORT_HEADERS = [
  "Endpoint ID",
  "Hostname",
  "MAC Address",
  "Collection State",
  "Manufacturer",
  "Model",
  "CPU Score",
  "Memory Score",
  "Storage Score",
  "Battery Score",
  "Overall Score",
  "Overall Band",
  "Recommendation Count",
  "Last Collection Timestamp (UTC)",
  "Last Failed Attempt (UTC)",
  "Last Attempt Error",
];

export function hardwareExportRows(items: HardwareListItem[]): CsvValue[][] {
  return items.map((item) => [
    item.endpointId,
    item.hostname,
    item.macAddress,
    item.state,
    item.manufacturer,
    item.model,
    item.cpuScore,
    item.memoryScore,
    item.storageScore,
    item.batteryScore,
    item.overallScore,
    item.overallBand,
    item.recommendationCount,
    item.collectedAt,
    item.lastAttemptFailedAt ?? (item.state === "FAILED" ? item.collectedAt : null),
    item.lastAttemptError,
  ]);
}
