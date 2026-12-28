package com.endpointposture.hardware;

import com.endpointposture.hardware.dto.HardwareHealthResponse;
import com.endpointposture.api.ApiPaging;
import com.endpointposture.warranty.WarrantyService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Reads and writes {@link HardwareHealthReport} +
 * {@link HardwareRecommendation}.
 * Every run, failed or not, is stored (evidence first). The "latest" reads
 * prefer
 * the newest successful run and attach a newer failure as a notice.
 *
 * <p>
 * Warranty is recomputed from the warranty table at read time, because days
 * remaining changes every day; the stored value is only a fallback.
 * </p>
 */
@Service
public class HardwareHealthService {

    // Illustrative bands - not yet confirmed against real fleet data. Change here
    // only.
    private static final int HEALTHY_THRESHOLD = 85;
    private static final int WARNING_THRESHOLD = 70;
    private static final int DEGRADED_THRESHOLD = 50;

    private final HardwareHealthRepository healthRepository;
    private final HardwareRecommendationRepository recommendationRepository;
    private final WarrantyService warrantyService;

    public HardwareHealthService(HardwareHealthRepository healthRepository,
            HardwareRecommendationRepository recommendationRepository,
            WarrantyService warrantyService) {
        this.healthRepository = healthRepository;
        this.recommendationRepository = recommendationRepository;
        this.warrantyService = warrantyService;
    }

    public record RecommendationInput(String priority, String area, String action) {
    }

    @Transactional
    public HardwareHealthResponse recordReport(
            UUID endpointId, UUID jobId,
            String manufacturer, String model, String serialNumber, String biosVersion,
            int cpuScore, int memoryScore, int storageScore, Integer batteryScore,
            Integer hardwareEventCount, String warrantyStatus, Integer warrantyDaysRemaining,
            Map<String, Object> rawReport, Instant collectedAt,
            List<RecommendationInput> recommendations) {
        // Overall = simple average of the components that apply.
        int componentSum = cpuScore + memoryScore + storageScore;
        int componentCount = 3;
        if (batteryScore != null) {
            componentSum += batteryScore;
            componentCount++;
        }
        int overallScore = Math.round(componentSum / (float) componentCount);
        HardwareBand band = bandFor(overallScore);

        HardwareHealthReport report = HardwareHealthReport.builder()
                .endpointId(endpointId)
                .jobId(jobId)
                .manufacturer(manufacturer)
                .model(model)
                .serialNumber(serialNumber)
                .biosVersion(biosVersion)
                .cpuScore(cpuScore)
                .memoryScore(memoryScore)
                .storageScore(storageScore)
                .batteryScore(batteryScore)
                .overallScore(overallScore)
                .overallBand(band)
                .hardwareEventCount(hardwareEventCount)
                .warrantyStatus(warrantyStatus)
                .warrantyDaysRemaining(warrantyDaysRemaining)
                .rawReport(rawReport)
                .collectedAt(collectedAt)
                .succeeded(true)
                .errorMessage(null)
                .build();

        report = healthRepository.save(report);

        UUID reportId = report.getId();
        healthRepository.updateEndpointLatest(endpointId, reportId, true, report.getCollectedAt());
        healthRepository.updateEndpointGood(endpointId, reportId, band.name(), overallScore,
                batteryScore, report.getCollectedAt());
        for (RecommendationInput r : recommendations) {
            if (r.area() == null || r.action() == null)
                continue; // skip malformed entries silently
            HardwareRecommendation.RecommendationPriority priority = parsePriority(r.priority());
            recommendationRepository.save(HardwareRecommendation.builder()
                    .hardwareHealthId(reportId)
                    .priority(priority)
                    .area(r.area())
                    .action(r.action())
                    .build());
        }

        return toResponse(report);
    }

    /**
     * Records a check that never produced a scoreable report: succeeded=false,
     * scores null (never zero).
     */
    @Transactional
    public HardwareHealthResponse recordFailure(UUID endpointId, UUID jobId, String reason) {
        String detail = reason == null ? "Unknown failure" : reason;

        HardwareHealthReport report = HardwareHealthReport.builder()
                .endpointId(endpointId)
                .jobId(jobId)
                .succeeded(false)
                .errorMessage(detail)
                .rawReport(Map.of("error", detail))
                .collectedAt(Instant.now())
                .build();

        report = healthRepository.save(report);
        healthRepository.updateEndpointLatest(endpointId, report.getId(), false, report.getCollectedAt());
        return toResponse(report);
    }

    @Transactional(readOnly = true)
    public List<HardwareHealthResponse> getHistoryForEndpoint(UUID endpointId) {
        return toResponses(healthRepository.findByEndpointIdOrderByCollectedAtDescIdDesc(endpointId), Map.of());
    }

    @Transactional(readOnly = true)
    public long historyCount(UUID endpointId) {
        return healthRepository.countByEndpointId(endpointId);
    }

    @Transactional(readOnly = true)
    public List<HardwareHealthResponse> getHistoryForEndpoint(UUID endpointId, int page, int size) {
        return toResponses(
                healthRepository.findByEndpointIdOrderByCollectedAtDescIdDesc(endpointId, ApiPaging.of(page, size)),
                Map.of());
    }

    @Transactional(readOnly = true)
    public HardwareHealthResponse getLatestForEndpoint(UUID endpointId) {
        HardwareHealthReport newest = healthRepository.findFirstByEndpointIdOrderByCollectedAtDesc(endpointId)
                .orElseThrow(() -> new HardwareHealthNotFoundException(endpointId.toString()));

        if (newest.isSucceeded()) {
            return toResponse(newest);
        }

        return healthRepository.findFirstByEndpointIdAndSucceededTrueOrderByCollectedAtDesc(endpointId)
                .map(good -> toResponse(good, newest.getCollectedAt(), newest.getErrorMessage()))
                .orElseGet(() -> toResponse(newest));
    }

    @Transactional(readOnly = true)
    public List<HardwareHealthResponse> getLatestForAllEndpoints() {
        Map<UUID, HardwareHealthReport> lastGood = new HashMap<>();
        for (HardwareHealthReport ok : healthRepository.findLatestSuccessfulPerEndpoint()) {
            lastGood.put(ok.getEndpointId(), ok);
        }

        List<HardwareHealthReport> newestRows = healthRepository.findLatestPerEndpoint();
        List<HardwareHealthReport> displayRows = new ArrayList<>(newestRows.size());
        Map<UUID, HardwareHealthReport> failedAttemptByDisplayedRow = new HashMap<>();
        for (HardwareHealthReport newest : newestRows) {
            if (!newest.isSucceeded() && lastGood.containsKey(newest.getEndpointId())) {
                HardwareHealthReport good = lastGood.get(newest.getEndpointId());
                displayRows.add(good);
                failedAttemptByDisplayedRow.put(good.getId(), newest);
            } else {
                displayRows.add(newest);
            }
        }
        return toResponses(displayRows, failedAttemptByDisplayedRow);
    }

    HardwareBand bandFor(int score) {
        if (score >= HEALTHY_THRESHOLD)
            return HardwareBand.HEALTHY;
        if (score >= WARNING_THRESHOLD)
            return HardwareBand.WARNING;
        if (score >= DEGRADED_THRESHOLD)
            return HardwareBand.DEGRADED;
        return HardwareBand.CRITICAL;
    }

    private HardwareRecommendation.RecommendationPriority parsePriority(String raw) {
        if (raw == null)
            return HardwareRecommendation.RecommendationPriority.MEDIUM;
        try {
            return HardwareRecommendation.RecommendationPriority.valueOf(raw.trim().toUpperCase());
        } catch (IllegalArgumentException e) {
            return HardwareRecommendation.RecommendationPriority.MEDIUM;
        }
    }

    private HardwareHealthResponse toResponse(HardwareHealthReport r) {
        return toResponse(r, null, null);
    }

    private HardwareHealthResponse toResponse(HardwareHealthReport r, Instant lastAttemptFailedAt,
            String lastAttemptError) {
        return toResponses(List.of(r), lastAttemptFailedAt == null ? Map.of()
                : Map.of(r.getId(),
                        HardwareHealthReport.builder().collectedAt(lastAttemptFailedAt).errorMessage(lastAttemptError)
                                .build()))
                .get(0);
    }

    private List<HardwareHealthResponse> toResponses(List<HardwareHealthReport> reports,
            Map<UUID, HardwareHealthReport> failedAttemptByDisplayedRow) {
        if (reports.isEmpty())
            return List.of();
        List<UUID> ids = reports.stream().map(HardwareHealthReport::getId).distinct().toList();
        Map<UUID, List<HardwareHealthResponse.RecommendationDto>> recommendations = new HashMap<>();
        for (HardwareRecommendation recommendation : recommendationRepository.findByHardwareHealthIdIn(ids)) {
            recommendations.computeIfAbsent(recommendation.getHardwareHealthId(), ignored -> new ArrayList<>())
                    .add(new HardwareHealthResponse.RecommendationDto(recommendation.getPriority().name(),
                            recommendation.getArea(), recommendation.getAction()));
        }
        Map<String, WarrantyService.Info> warranties;
        if (reports.size() == 1) {
            String serial = reports.get(0).getSerialNumber();
            WarrantyService.Info single = warrantyService.describe(serial);
            warranties = single == null ? Map.of() : Map.of(WarrantyService.normalizeSerial(serial), single);
        } else {
            Map<String, WarrantyService.Info> warrantyResults = warrantyService.describeAll(
                    reports.stream().map(HardwareHealthReport::getSerialNumber).toList());
            warranties = warrantyResults == null ? Map.of() : warrantyResults;
        }
        return reports.stream().map(report -> {
            HardwareHealthReport failedAttempt = failedAttemptByDisplayedRow.get(report.getId());
            WarrantyService.Info warranty = warranties.get(WarrantyService.normalizeSerial(report.getSerialNumber()));
            String warrantyStatus = warranty == null ? report.getWarrantyStatus() : warranty.status();
            Integer warrantyDays = report.getWarrantyDaysRemaining();
            if (warranty != null)
                warrantyDays = warranty.daysRemaining();
            return new HardwareHealthResponse(report.getId(), report.getEndpointId(), report.getJobId(),
                    report.getManufacturer(), report.getModel(), report.getSerialNumber(), report.getBiosVersion(),
                    report.getCpuScore(), report.getMemoryScore(), report.getStorageScore(), report.getBatteryScore(),
                    report.getOverallScore(), report.getOverallBand(), report.getHardwareEventCount(),
                    warrantyStatus, warrantyDays,
                    report.getCollectedAt(), report.isSucceeded(), report.getErrorMessage(),
                    failedAttempt == null ? null : failedAttempt.getCollectedAt(),
                    failedAttempt == null ? null : failedAttempt.getErrorMessage(),
                    recommendations.getOrDefault(report.getId(), List.of()));
        }).toList();
    }
}
