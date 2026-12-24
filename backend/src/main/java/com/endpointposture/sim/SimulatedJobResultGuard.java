package com.endpointposture.sim;

import com.endpointposture.job.JobType;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

/** Serializes simulator evidence writes for a job and makes successful replays idempotent. */
@Service
@Profile("sim")
public class SimulatedJobResultGuard {
    private static final String LOCK_JOB = "SELECT id FROM posture_job WHERE id = ? FOR UPDATE";
    private static final String POSTURE_EVIDENCE_EXISTS = """
            SELECT EXISTS (
                SELECT 1 FROM assessment a
                JOIN endpoint_inventory i ON i.assessment_id = a.id
                WHERE a.job_id = ?
            )
            """;
    private static final String HARDWARE_EVIDENCE_EXISTS = """
            SELECT EXISTS (
                SELECT 1 FROM hardware_health
                WHERE job_id = ? AND succeeded = true
            )
            """;

    private final JdbcTemplate jdbc;

    public SimulatedJobResultGuard(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Executes a simulated write only when no successful evidence exists yet.
     * The job-row lock and ingestion action share one transaction, so concurrent
     * duplicate dispatches cannot both append evidence.
     */
    @Transactional
    public boolean runOnce(UUID jobId, JobType type, Runnable action) {
        if (jobId == null || action == null) throw new IllegalArgumentException("Job identity and action are required");
        if (type != JobType.POSTURE_CHECK && type != JobType.HARDWARE_CHECK)
            throw new IllegalArgumentException("Unsupported simulated job type");

        jdbc.queryForObject(LOCK_JOB, UUID.class, jobId);
        String evidenceQuery = type == JobType.POSTURE_CHECK
                ? POSTURE_EVIDENCE_EXISTS
                : HARDWARE_EVIDENCE_EXISTS;
        Boolean exists = jdbc.queryForObject(evidenceQuery, Boolean.class, jobId);
        if (Boolean.TRUE.equals(exists)) return false;

        action.run();
        return true;
    }
}
