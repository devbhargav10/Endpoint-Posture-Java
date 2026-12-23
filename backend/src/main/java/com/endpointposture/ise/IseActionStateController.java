package com.endpointposture.ise;

import com.endpointposture.api.ApiPaging;
import com.endpointposture.ise.dto.IseActionStateResponse;
import com.endpointposture.endpoint.dto.PageResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import org.springframework.web.bind.annotation.RequestParam;

/**
 * Exposes fleet-wide ISE enforcement state derived from the audit log.
 * Open to any authenticated user.
 */
@RestController
@RequestMapping("/api/v1/ise/actions")
@Tag(name = "ISE action state", description = "Fleet-wide ISE enforcement states derived from audit history.")
public class IseActionStateController {

    private final IseActionStateService service;

    public IseActionStateController(IseActionStateService service) {
        this.service = service;
    }

    @Operation(summary = "Latest enforcement action per endpoint (legacy array)")
    @GetMapping("/state")
    public List<IseActionStateResponse> getEnforcementStates(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "100") int size) {
        return service.getLatestEnforcementStates(page, size);
    }

    @Operation(summary = "Page through latest enforcement state per endpoint",
            description = "Zero-based page; size defaults to 25 and is capped at 200. Sorted by endpoint ID.")
    @GetMapping("/state/page")
    public PageResponse<IseActionStateResponse> getEnforcementStatesPage(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "" + ApiPaging.DEFAULT_SIZE) int size) {
        return service.getLatestEnforcementStatesPage(page, size);
    }
}
