package com.endpointposture.sim;

import com.endpointposture.hardware.HardwareHealthService;
import com.endpointposture.job.AgentCommand;
import com.endpointposture.job.AgentRunner;
import com.endpointposture.job.LocalProcessAgentRunner;
import com.endpointposture.posture.PostureIngestService;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.*;

class SimulatedAgentRunnerTest {
    private final PostureIngestService ingest = mock(PostureIngestService.class);
    private final HardwareHealthService hardware = mock(HardwareHealthService.class);
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);

    @Test
    void postureJobUsesTheProductionIngestionServiceAndStableSimIdentity() throws Exception {
        SimulatedAgentRunner runner = new SimulatedAgentRunner(ingest, hardware, jdbc, 0, 0);
        AgentCommand command = command("posture_agent.ps1", "10.0.0.42", "job-42");

        var result = runner.run(command);

        assertEquals(0, result.exitCode());
        verify(ingest).ingest(argThat(report -> report.macAddress().equals(SimIdentity.mac(42))
                && report.hostname().equals("SIM-00042")
                && report.osName().equals("Microsoft Windows 11 Pro")
                && report.jobId().equals("job-42")
                && report.inventory() != null));
        verifyNoInteractions(hardware, jdbc);
    }

    @Test
    void hardwareJobUsesTheProductionHardwareServiceForTheSeededEndpoint() throws Exception {
        var jobId = java.util.UUID.randomUUID();
        when(jdbc.queryForObject(any(String.class), eq(java.util.UUID.class), any()))
                .thenReturn(java.util.UUID.randomUUID());
        SimulatedAgentRunner runner = new SimulatedAgentRunner(ingest, hardware, jdbc, 0, 0);

        var result = runner.run(command("hardware_health_agent.ps1", "10.0.0.42", jobId.toString()));

        assertEquals(0, result.exitCode());
        verify(hardware).recordReport(any(), eq(jobId),
                eq("SimCorp"), eq("Sim Laptop"), eq("SIM-SN-42"), any(), anyInt(), anyInt(), anyInt(), any(), any(),
                any(), any(), eq(Map.of("sim", true)), any(), any());
        verifyNoInteractions(ingest);
    }

    @Test
    void failedAttemptDoesNotIngestAndARepeatCanSucceed() throws Exception {
        AgentCommand command = command("posture_agent.ps1", "10.0.0.42", "job-42");
        var failed = new SimulatedAgentRunner(ingest, hardware, jdbc, 0, 100).run(command);

        assertEquals(1, failed.exitCode());
        verifyNoInteractions(ingest, hardware, jdbc);

        var retried = new SimulatedAgentRunner(ingest, hardware, jdbc, 0, 0).run(command);

        assertEquals(0, retried.exitCode());
        verify(ingest).ingest(argThat(report -> "job-42".equals(report.jobId())));
        verifyNoInteractions(hardware, jdbc);
    }

    @Test
    void unsupportedJobsFailWithoutCallingServices() throws Exception {
        var runner = new SimulatedAgentRunner(ingest, hardware, jdbc, 0, 0);

        var result = runner.run(command("diagnostic_agent.ps1", "10.0.0.42", "job-42"));

        assertEquals(1, result.exitCode());
        verifyNoInteractions(ingest, hardware, jdbc);
    }

    @Test
    void simProfileSelectsSimulatorAndExcludesLocalPowerShellRunner() {
        new ApplicationContextRunner()
                .withUserConfiguration(SimRunnerConfiguration.class)
                .withPropertyValues("spring.profiles.active=sim")
                .run(context -> {
                    assertFalse(context.getBeansOfType(LocalProcessAgentRunner.class).containsKey("localProcessAgentRunner"));
                    assertInstanceOf(SimulatedAgentRunner.class, context.getBean(AgentRunner.class));
                });
    }

    private static AgentCommand command(String script, String ip, String jobId) {
        return new AgentCommand(List.of("powershell.exe", "-File", script, "-ComputerName", ip,
                "-JobId", jobId), 10, Map.of());
    }

    @Configuration(proxyBeanMethods = false)
    @Import({SimulatedAgentRunner.class, LocalProcessAgentRunner.class})
    static class SimRunnerConfiguration {
        @Bean PostureIngestService postureIngestService() { return mock(PostureIngestService.class); }
        @Bean HardwareHealthService hardwareHealthService() { return mock(HardwareHealthService.class); }
        @Bean JdbcTemplate jdbcTemplate() { return mock(JdbcTemplate.class); }
    }
}
