package com.endpointposture.workerruntime.execution;

import com.endpointposture.workerruntime.api.ClaimedJob;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.condition.EnabledOnOs;
import org.junit.jupiter.api.condition.OS;

import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Phase H / H.1 integration and contract tests for WinRM remote endpoint collection.
 * Live WinRM tests require the explicit opt-in, a target hostname, and an exact
 * approved-host match under the reserved .test DNS suffix.
 */
@EnabledOnOs(OS.WINDOWS)
class WinRmRemoteEndpointIntegrationTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final UUID JOB_ID = UUID.fromString("223e4567-e89b-12d3-a456-426614174000");
    private static final Path SCRIPTS = Path.of("..", "scripts").toAbsolutePath().normalize();

    private static ClaimedJob sampleClaimedJob(String jobType) {
        return new ClaimedJob(
                JOB_ID,
                1,
                jobType,
                null,
                Instant.now().plusSeconds(120)
        );
    }

    private static ValidatedJob sampleValidatedJob(String scriptName, String jobType) {
        return new ValidatedJob(JOB_ID, 1, jobType, scriptName, List.of("-OutputOnly"), Duration.ofSeconds(30));
    }

    @Test
    void unreachableHostDiagnosticReportsWinRmUnavailableGracefully() throws Exception {
        Path script = SCRIPTS.resolve("diagnostic_agent.ps1");
        assertTrue(Files.isRegularFile(script));

        ProcessBuilder builder = new ProcessBuilder(
                "powershell.exe", "-NoLogo", "-NoProfile", "-NonInteractive",
                "-ExecutionPolicy", "Bypass", "-File", script.toString(),
                "-ComputerName", "192.0.2.1",
                "-JobId", JOB_ID.toString(),
                "-WinRmOpenTimeoutSec", "2",
                "-WinRmOperationTimeoutSec", "5",
                "-OutputOnly"
        );
        builder.redirectErrorStream(true);
        builder.environment().put("POSTURE_API_KEY", "phase-h-offline-test");

        Process process = builder.start();
        assertTrue(process.waitFor(30, TimeUnit.SECONDS), "diagnostic_agent.ps1 timed out");
        String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);

        assertTrue(output.contains("RESULT_JSON:"), "Expected RESULT_JSON line: " + output);
        String jsonLine = output.lines().filter(l -> l.startsWith("RESULT_JSON:"))
                .reduce((a, b) -> b).orElseThrow();
        JsonNode envelope = JSON.readTree(jsonLine.substring("RESULT_JSON:".length()).trim());
        assertEquals(JOB_ID.toString(), envelope.path("jobId").asText());
        assertEquals("DIAGNOSTIC_CHECK", envelope.path("jobType").asText());
        assertTrue(List.of("SUCCESS", "PARTIAL", "FAILED").contains(envelope.path("collectionOutcome").asText()));
    }

    @Test
    void partialInventoryWithRestrictedFieldsHandsOffWithoutCrashing() throws Exception {
        JsonNode partialEnvelope = JSON.readTree("""
                {
                  "schemaVersion": 1,
                  "jobId": "223e4567-e89b-12d3-a456-426614174000",
                  "jobType": "POSTURE_CHECK",
                  "collectionOutcome": "PARTIAL",
                  "reportPayload": {
                    "checks": {"firewall": true},
                    "inventory": {"os": "Windows 11 Enterprise", "tpm": null},
                    "hardware": {"manufacturer": "QEMU"},
                    "collectedAt": "2026-12-21T05:30:00Z"
                  },
                  "errors": [],
                  "warnings": ["Win32_Tpm restricted for non-admin test account"]
                }
                """);

        InMemoryJobResultHandoff handoff = new InMemoryJobResultHandoff();
        try (PowerShellJobHandler handler = new PowerShellJobHandler(
                claimed -> sampleValidatedJob("posture_agent.ps1", "POSTURE_CHECK"),
                (claimed, job) -> new PowerShellExecutor.ExecutionResult(0, partialEnvelope, false, false),
                new PrintStream(new ByteArrayOutputStream()),
                handoff)) {
            handler.handle(sampleClaimedJob("POSTURE_CHECK"));
            long deadline = System.currentTimeMillis() + 5000;
            while (handler.isBusy() && !handoff.hasPendingResults() && System.currentTimeMillis() < deadline) {
                Thread.sleep(20);
            }
            assertTrue(handoff.hasPendingResults(), "Expected PARTIAL result in handoff");
            CompletedJobResult completed = handoff.poll();
            assertNotNull(completed);
            assertEquals("PARTIAL", completed.envelope().path("collectionOutcome").asText());
            assertTrue(completed.envelope().path("reportPayload").path("inventory").path("tpm").isNull());
        }
    }

    @Test
    void malformedResponseOrTimeoutFailsClosedWithoutDroppingOrCorruptingHandoff() throws Exception {
        InMemoryJobResultHandoff handoff = new InMemoryJobResultHandoff();
        try (PowerShellJobHandler handler = new PowerShellJobHandler(
                claimed -> sampleValidatedJob("posture_agent.ps1", "POSTURE_CHECK"),
                (claimed, job) -> {
                    throw new IllegalStateException("Malformed or missing RESULT_JSON from remote endpoint");
                },
                new PrintStream(new ByteArrayOutputStream()),
                handoff)) {
            handler.handle(sampleClaimedJob("POSTURE_CHECK"));
            long deadline = System.currentTimeMillis() + 5000;
            while (System.currentTimeMillis() < deadline && !handler.isBusy()) {
                Thread.sleep(10);
            }
            Thread.sleep(100);
            assertFalse(handoff.hasPendingResults(), "Malformed execution must not hand off a result");
            assertTrue(handler.isBusy(), "Handler must fail closed (blocked) on pre-handoff failure");
        }
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "EP_WINRM_ALLOW_REMOTE_TEST", matches = "true")
    @EnabledIfEnvironmentVariable(named = "EP_WINRM_TEST_HOST", matches = ".+")
    void remotePostureInventoryCollectsExpectedFieldsAndHandlesRestrictedGracefully() throws Exception {
        String host = validatedLabHost();
        String credPath = validatedCredentialPath();

        List<String> command = new ArrayList<>(List.of(
                "powershell.exe", "-NoLogo", "-NoProfile", "-NonInteractive",
                "-ExecutionPolicy", "Bypass", "-File", SCRIPTS.resolve("posture_agent.ps1").toString(),
                "-ComputerName", host,
                "-JobId", JOB_ID.toString(),
                "-CimOperationTimeoutSec", "20",
                "-OutputOnly"
        ));
        if (credPath != null && !credPath.isBlank()) {
            command.addAll(List.of("-CommonCredPath", credPath));
        }

        ProcessBuilder builder = new ProcessBuilder(command);
        builder.redirectErrorStream(true);
        builder.environment().put("POSTURE_API_KEY", "phase-h-remote-test");

        Process process = builder.start();
        assertTrue(process.waitFor(120, TimeUnit.SECONDS), "Remote posture_agent.ps1 timed out");
        String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);

        assertTrue(output.contains("RESULT_JSON:"), "Missing RESULT_JSON: " + output);
        String jsonLine = output.lines().filter(l -> l.startsWith("RESULT_JSON:"))
                .reduce((a, b) -> b).orElseThrow();
        JsonNode envelope = JSON.readTree(jsonLine.substring("RESULT_JSON:".length()).trim());
        String outcome = envelope.path("collectionOutcome").asText();
        assertTrue(List.of("SUCCESS", "PARTIAL").contains(outcome),
                "Expected SUCCESS or PARTIAL from real test endpoint, got " + outcome + ": " + output);

        JsonNode payload = envelope.path("reportPayload");
        assertTrue(payload.isObject());
        assertTrue(payload.has("checks"));
        assertTrue(payload.has("inventory"));
        assertTrue(payload.has("hardware"));
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "EP_WINRM_ALLOW_REMOTE_TEST", matches = "true")
    @EnabledIfEnvironmentVariable(named = "EP_WINRM_TEST_HOST", matches = ".+")
    void remoteHardwareInventoryCollectsIdentityAndHandlesRestrictedGracefully() throws Exception {
        String host = validatedLabHost();
        String credPath = validatedCredentialPath();

        List<String> command = new ArrayList<>(List.of(
                "powershell.exe", "-NoLogo", "-NoProfile", "-NonInteractive",
                "-ExecutionPolicy", "Bypass", "-File", SCRIPTS.resolve("hardware_health_agent.ps1").toString(),
                "-ComputerName", host,
                "-JobId", JOB_ID.toString(),
                "-CimOperationTimeoutSec", "20",
                "-OutputOnly"
        ));
        if (credPath != null && !credPath.isBlank()) {
            command.addAll(List.of("-CommonCredPath", credPath));
        }

        ProcessBuilder builder = new ProcessBuilder(command);
        builder.redirectErrorStream(true);
        builder.environment().put("POSTURE_API_KEY", "phase-h-remote-hw-test");

        Process process = builder.start();
        assertTrue(process.waitFor(120, TimeUnit.SECONDS), "Remote hardware_health_agent.ps1 timed out");
        String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);

        assertTrue(output.contains("RESULT_JSON:"), "Missing RESULT_JSON: " + output);
        String jsonLine = output.lines().filter(l -> l.startsWith("RESULT_JSON:"))
                .reduce((a, b) -> b).orElseThrow();
        JsonNode envelope = JSON.readTree(jsonLine.substring("RESULT_JSON:".length()).trim());
        assertTrue(List.of("SUCCESS", "PARTIAL").contains(envelope.path("collectionOutcome").asText()),
                "Unexpected hardware outcome: " + output);
        JsonNode payload = envelope.path("reportPayload");
        assertTrue(payload.has("endpoint"));
        assertTrue(payload.has("cpuMemory"));
        assertTrue(payload.has("storage"));
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "EP_WINRM_ALLOW_REMOTE_TEST", matches = "true")
    @EnabledIfEnvironmentVariable(named = "EP_WINRM_TEST_HOST", matches = ".+")
    void remoteAuthFailureReturnsFailedEnvelope() throws Exception {
        String host = validatedLabHost();
        ProcessBuilder builder = new ProcessBuilder(
                "powershell.exe", "-NoLogo", "-NoProfile", "-NonInteractive",
                "-ExecutionPolicy", "Bypass", "-File", SCRIPTS.resolve("posture_agent.ps1").toString(),
                "-ComputerName", host,
                "-JobId", JOB_ID.toString(),
                "-Username", "invalid-phase-h-user",
                "-PlainPassword", "invalid-phase-h-password",
                "-CimOperationTimeoutSec", "10",
                "-OutputOnly"
        );
        builder.redirectErrorStream(true);
        builder.environment().put("POSTURE_API_KEY", "phase-h-auth-fail-test");

        Process process = builder.start();
        assertTrue(process.waitFor(60, TimeUnit.SECONDS), "Auth failure test timed out");
        String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);

        assertTrue(output.contains("RESULT_JSON:"), "Missing RESULT_JSON: " + output);
        String jsonLine = output.lines().filter(l -> l.startsWith("RESULT_JSON:"))
                .reduce((a, b) -> b).orElseThrow();
        JsonNode envelope = JSON.readTree(jsonLine.substring("RESULT_JSON:".length()).trim());
        assertEquals("FAILED", envelope.path("collectionOutcome").asText());
        assertTrue(envelope.path("errors").size() > 0);
    }

    private static String validatedLabHost() {
        String host = System.getenv("EP_WINRM_TEST_HOST");
        String approved = System.getenv("EP_WINRM_APPROVED_TEST_HOST");
        return normalizeApprovedLabHost(host, approved);
    }

    private static String validatedCredentialPath() {
        String configured = System.getenv("EP_WINRM_CRED_PATH");
        if (configured == null || configured.isBlank()) {
            throw new IllegalArgumentException("EP_WINRM_CRED_PATH must identify the DPAPI credential file for the test account.");
        }
        Path credentialPath = Path.of(configured).toAbsolutePath().normalize();
        if (!Files.isRegularFile(credentialPath)) {
            throw new IllegalArgumentException("EP_WINRM_CRED_PATH must identify an existing regular file.");
        }
        return credentialPath.toString();
    }

    static String normalizeApprovedLabHost(String configuredHost, String approvedHost) {
        if (configuredHost == null || configuredHost.isBlank()) {
            throw new IllegalArgumentException("EP_WINRM_TEST_HOST must be a nonblank hostname.");
        }
        if (approvedHost == null || approvedHost.isBlank()) {
            throw new IllegalArgumentException("EP_WINRM_APPROVED_TEST_HOST must be configured for live tests.");
        }
        String host = normalizeDnsName(configuredHost);
        String approved = normalizeDnsName(approvedHost);
        if (!host.endsWith(".test") || !approved.endsWith(".test")) {
            throw new IllegalArgumentException("WinRM live tests require a hostname under the reserved .test suffix.");
        }
        if (!host.equals(approved)) {
            throw new IllegalArgumentException("EP_WINRM_TEST_HOST does not exactly match EP_WINRM_APPROVED_TEST_HOST.");
        }
        return host;
    }

    private static String normalizeDnsName(String value) {
        String name = value.trim().toLowerCase(java.util.Locale.ROOT);
        if (name.endsWith(".")) name = name.substring(0, name.length() - 1);
        if (name.length() > 253 || name.isBlank() || name.contains("*") ||
                !name.matches("(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}")) {
            throw new IllegalArgumentException("WinRM live-test targets must be concrete DNS hostnames; IPs, URLs, and wildcards are rejected.");
        }
        return name;
    }

    @Test
    void approvedLabHostRequiresExactReservedTestHostname() {
        assertEquals("ep-winrm-01.endpoint-posture.test",
                normalizeApprovedLabHost("EP-WINRM-01.endpoint-posture.test.", "ep-winrm-01.endpoint-posture.test"));
    }

    @Test
    void approvedLabHostRejectsBlankWildcardIpUrlAndUnexpectedHost() {
        assertThrows(IllegalArgumentException.class, () -> normalizeApprovedLabHost(" ", "ep-winrm-01.endpoint-posture.test"));
        assertThrows(IllegalArgumentException.class, () -> normalizeApprovedLabHost("*.endpoint-posture.test", "*.endpoint-posture.test"));
        assertThrows(IllegalArgumentException.class, () -> normalizeApprovedLabHost("192.0.2.10", "192.0.2.10"));
        assertThrows(IllegalArgumentException.class, () -> normalizeApprovedLabHost("https://ep-winrm-01.endpoint-posture.test", "ep-winrm-01.endpoint-posture.test"));
        assertThrows(IllegalArgumentException.class, () -> normalizeApprovedLabHost("prod.example.com", "prod.example.com"));
        assertThrows(IllegalArgumentException.class, () -> normalizeApprovedLabHost("ep-winrm-02.endpoint-posture.test", "ep-winrm-01.endpoint-posture.test"));
    }
}
