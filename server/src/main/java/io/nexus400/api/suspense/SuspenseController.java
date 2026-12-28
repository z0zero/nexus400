package io.nexus400.api.suspense;

import io.nexus400.api.web.Paging;
import io.nexus400.query.PageResult;
import io.nexus400.query.suspense.SuspenseItem;
import io.nexus400.query.suspense.SuspenseQueries;
import io.nexus400.query.suspense.SuspenseStatus;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
class SuspenseController {

    private final SuspenseQueries suspense;

    SuspenseController(SuspenseQueries suspense) {
        this.suspense = suspense;
    }

    @GetMapping("/api/v1/suspense")
    @PreAuthorize("hasAuthority('recon:read')")
    PageResult<SuspenseItem> items(@RequestParam(required = false) SuspenseStatus status, @Valid Paging paging) {
        return suspense.items(status, paging.request());
    }
}
