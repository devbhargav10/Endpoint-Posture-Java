package com.endpointposture.sim;

import com.endpointposture.job.JobType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.jdbc.JdbcTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

@JdbcTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import(SimulatedJobResultGuard.class)
@ActiveProfiles("sim")
@Testcontainers
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class SimulatedJobResultGuardPostgresTest {
    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16");

    @DynamicPropertySource
    static void databaseProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private SimulatedJobResultGuard guard;

    @BeforeEach
    void clearMigratedEvidenceRows() {
        jdbc.execute("TRUNCATE TABLE endpoint CASCADE");
    }

    @Test
    void duplicatePostureDeliveryIsSuppressedForPersistedAssessmentAndInventory() {
        UUID jobId = createJob();
        AtomicInteger writes = new AtomicInteger();

        assertTrue(guard.runOnce(jobId, JobType.POSTURE_CHECK, () -> writePostureEvidence(jobId)));
        assertFalse(guard.runOnce(jobId, JobType.POSTURE_CHECK, () -> writes.incrementAndGet()));

        assertEquals(0, writes.get());
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM assessment WHERE job_id = ?", Integer.class, jobId));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM endpoint_inventory", Integer.class));
    }

    @Test
    void duplicateHardwareDeliveryIsSuppressedOnlyAfterSuccessfulEvidence() {
        UUID jobId = createJob();
        AtomicInteger writes = new AtomicInteger();

        assertTrue(guard.runOnce(jobId, JobType.HARDWARE_CHECK,
                () -> writeHardwareEvidence(jobId, false)));
        assertTrue(guard.runOnce(jobId, JobType.HARDWARE_CHECK,
                () -> writeHardwareEvidence(jobId, true)));
        assertFalse(guard.runOnce(jobId, JobType.HARDWARE_CHECK, writes::incrementAndGet));

        assertEquals(0, writes.get());
        assertEquals(2, jdbc.queryForObject("SELECT COUNT(*) FROM hardware_health WHERE job_id = ?", Integer.class, jobId));
    }

    @Test
    void failedWriteRollsBackAndCanBeRetried() {
        UUID jobId = createJob();

        assertThrows(IllegalStateException.class, () -> guard.runOnce(jobId, JobType.POSTURE_CHECK, () -> {
            writePostureEvidence(jobId);
            throw new IllegalStateException("simulated write failure");
        }));

        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM assessment WHERE job_id = ?", Integer.class, jobId));
        assertTrue(guard.runOnce(jobId, JobType.POSTURE_CHECK, () -> writePostureEvidence(jobId)));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM assessment WHERE job_id = ?", Integer.class, jobId));
    }

    @Test
    void concurrentPostureDispatchesSerializeAndOnlyWriteOnce() throws Exception {
        UUID jobId = createJob();
        CountDownLatch firstActionStarted = new CountDownLatch(1);
        CountDownLatch allowFirstTransactionToFinish = new CountDownLatch(1);
        CountDownLatch secondDispatchStarted = new CountDownLatch(1);
        AtomicInteger writes = new AtomicInteger();

        try (ExecutorService executor = Executors.newFixedThreadPool(2)) {
            Future<Boolean> first = executor.submit(() -> guard.runOnce(jobId, JobType.POSTURE_CHECK, () -> {
                writes.incrementAndGet();
                writePostureEvidence(jobId);
                firstActionStarted.countDown();
                await(allowFirstTransactionToFinish);
            }));
            assertTrue(firstActionStarted.await(10, TimeUnit.SECONDS));

            Future<Boolean> second = executor.submit(() -> {
                secondDispatchStarted.countDown();
                return guard.runOnce(jobId, JobType.POSTURE_CHECK, writes::incrementAndGet);
            });
            assertTrue(secondDispatchStarted.await(10, TimeUnit.SECONDS));
            assertThrows(TimeoutException.class, () -> second.get(250, TimeUnit.MILLISECONDS));

            allowFirstTransactionToFinish.countDown();
            assertTrue(first.get(10, TimeUnit.SECONDS));
            assertFalse(second.get(10, TimeUnit.SECONDS));
        } finally {
            allowFirstTransactionToFinish.countDown();
        }

        assertEquals(1, writes.get());
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM assessment WHERE job_id = ?", Integer.class, jobId));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM endpoint_inventory", Integer.class));
    }

    private UUID createJob() {
        UUID endpointId = UUID.randomUUID();
        UUID jobId = UUID.randomUUID();
        jdbc.update("INSERT INTO endpoint (id, mac_address) VALUES (?, ?)", endpointId,
                "02:00:00:" + String.format("%02X:%02X:%02X", jobId.hashCode() >>> 16 & 0xff,
                        jobId.hashCode() >>> 8 & 0xff, jobId.hashCode() & 0xff));
        jdbc.update("INSERT INTO posture_job (id, endpoint_id, job_type, status) VALUES (?, ?, ?, ?)",
                jobId, endpointId, "POSTURE_CHECK", "QUEUED");
        return jobId;
    }

    private void writePostureEvidence(UUID jobId) {
        UUID endpointId = endpointFor(jobId);
        UUID assessmentId = UUID.randomUUID();
        jdbc.update("INSERT INTO assessment (id, endpoint_id, job_id, status, started_at, completed_at) "
                        + "VALUES (?, ?, ?, 'COMPLIANT', now(), now())", assessmentId, endpointId, jobId);
        jdbc.update("INSERT INTO endpoint_inventory (id, endpoint_id, assessment_id) VALUES (?, ?, ?)",
                UUID.randomUUID(), endpointId, assessmentId);
    }

    private void writeHardwareEvidence(UUID jobId, boolean succeeded) {
        jdbc.update("INSERT INTO hardware_health (id, endpoint_id, job_id, cpu_score, memory_score, storage_score, "
                        + "overall_score, overall_band, raw_report, succeeded) "
                        + "VALUES (?, ?, ?, 80, 80, 80, 80, 'HEALTHY', '{}'::jsonb, ?)",
                UUID.randomUUID(), endpointFor(jobId), jobId, succeeded);
    }

    private UUID endpointFor(UUID jobId) {
        return jdbc.queryForObject("SELECT endpoint_id FROM posture_job WHERE id = ?", UUID.class, jobId);
    }

    private static void await(CountDownLatch latch) {
        try {
            assertTrue(latch.await(Duration.ofSeconds(10).toMillis(), TimeUnit.MILLISECONDS));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted while holding simulator job lock", e);
        }
    }
}
