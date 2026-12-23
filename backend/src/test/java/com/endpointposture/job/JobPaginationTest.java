package com.endpointposture.job;

import com.endpointposture.endpoint.EndpointRepository;
import com.endpointposture.endpoint.dto.PageResponse;
import com.endpointposture.job.dto.JobResponse;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageRequest;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class JobPaginationTest {
    @Test
    void serviceBoundsSizeAndReturnsPaginationMetadata() {
        PostureJobRepository jobs = mock(PostureJobRepository.class);
        JobService service = new JobService(jobs, mock(EndpointRepository.class));
        when(jobs.findRecent(any())).thenReturn(List.of());
        when(jobs.count()).thenReturn(450L);

        PageResponse<PostureJob> result = service.pageRecent(-1, 5000);

        assertEquals(0, result.page());
        assertEquals(200, result.size());
        assertEquals(450, result.total());
        verify(jobs).findRecent(PageRequest.of(0, 200));
    }

    @Test
    void appliesJobFiltersInTheDatabaseAndReturnsTheFilteredTotal() {
        PostureJobRepository jobs = mock(PostureJobRepository.class);
        JobService service = new JobService(jobs, mock(EndpointRepository.class));
        when(jobs.findRecentFiltered(any(), any(), any(), any())).thenReturn(List.of());
        when(jobs.countRecentFiltered(any(), any(), any())).thenReturn(7L);

        PageResponse<PostureJob> result = service.pageRecent(2, 25, JobStatus.FAILED, JobType.POSTURE_CHECK, "aa:bb");

        assertEquals(7, result.total());
        assertEquals(2, result.page());
        verify(jobs).findRecentFiltered(JobStatus.FAILED, JobType.POSTURE_CHECK, "aa:bb", PageRequest.of(2, 25));
        verify(jobs).countRecentFiltered(JobStatus.FAILED, JobType.POSTURE_CHECK, "aa:bb");
        verify(jobs, never()).findRecent(any());
    }

    @Test
    void reportsEmptyAndOutOfRangePagesWithoutChangingTheRequestedPageContract() {
        PostureJobRepository jobs = mock(PostureJobRepository.class);
        JobService service = new JobService(jobs, mock(EndpointRepository.class));
        when(jobs.findRecent(any())).thenReturn(List.of());
        when(jobs.count()).thenReturn(0L, 3L);

        PageResponse<PostureJob> empty = service.pageRecent(0, 25);
        PageResponse<PostureJob> outOfRange = service.pageRecent(4, 25);

        assertEquals(List.of(), empty.items());
        assertEquals(0, empty.total());
        assertEquals(0, empty.page());
        assertEquals(List.of(), outOfRange.items());
        assertEquals(3, outOfRange.total());
        assertEquals(4, outOfRange.page());
    }

    @Test
    void controllerExposesMetadataPageWithoutChangingLimitList() {
        JobService service = mock(JobService.class);
        JobController controller = new JobController(service);
        when(service.pageRecent(0, 1000, null, null, null)).thenReturn(new PageResponse<>(List.of(), 525, 0, 200));

        PageResponse<JobResponse> result = controller.page(0, 1000);

        assertEquals(525, result.total());
        assertEquals(200, result.size());
        verify(service).pageRecent(0, 1000, null, null, null);
    }
}
