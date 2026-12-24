package com.endpointposture.sim;

import com.endpointposture.job.JobType;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class SimulatedJobResultGuardTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);

    @Test
    void duplicatePostureDeliveryRunsIngestionOnlyOnce() {
        UUID jobId = UUID.randomUUID();
        AtomicInteger writes = new AtomicInteger();
        when(jdbc.queryForObject(contains("SELECT id FROM posture_job"), eq(UUID.class), eq(jobId)))
                .thenReturn(jobId);
        when(jdbc.queryForObject(contains("FROM assessment a"), eq(Boolean.class), eq(jobId)))
                .thenReturn(false, true);
        SimulatedJobResultGuard guard = new SimulatedJobResultGuard(jdbc);

        assertTrue(guard.runOnce(jobId, JobType.POSTURE_CHECK, writes::incrementAndGet));
        assertFalse(guard.runOnce(jobId, JobType.POSTURE_CHECK, writes::incrementAndGet));

        assertEquals(1, writes.get());
        verify(jdbc, times(2)).queryForObject(contains("SELECT id FROM posture_job"), eq(UUID.class), eq(jobId));
    }

    @Test
    void duplicateHardwareDeliveryRunsIngestionOnlyOnce() {
        UUID jobId = UUID.randomUUID();
        AtomicInteger writes = new AtomicInteger();
        when(jdbc.queryForObject(contains("SELECT id FROM posture_job"), eq(UUID.class), eq(jobId)))
                .thenReturn(jobId);
        when(jdbc.queryForObject(contains("FROM hardware_health"), eq(Boolean.class), eq(jobId)))
                .thenReturn(false, true);
        SimulatedJobResultGuard guard = new SimulatedJobResultGuard(jdbc);

        assertTrue(guard.runOnce(jobId, JobType.HARDWARE_CHECK, writes::incrementAndGet));
        assertFalse(guard.runOnce(jobId, JobType.HARDWARE_CHECK, writes::incrementAndGet));

        assertEquals(1, writes.get());
        verify(jdbc, times(2)).queryForObject(contains("SELECT id FROM posture_job"), eq(UUID.class), eq(jobId));
    }
}
