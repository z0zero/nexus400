package io.nexus400.api.recon;

import io.nexus400.api.web.Paging;
import io.nexus400.query.PageResult;
import io.nexus400.query.recon.ExceptionItem;
import io.nexus400.query.recon.ExceptionStatus;
import io.nexus400.query.recon.ReconQueries;
import io.nexus400.query.recon.ReconRun;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/recon")
class ReconController {

    private final ReconQueries reconciliations;

    ReconController(ReconQueries reconciliations) {
        this.reconciliations = reconciliations;
    }

    @GetMapping("/runs")
    @PreAuthorize("hasAuthority('recon:read')")
    PageResult<ReconRun> runs(@Valid Paging paging) {
        return reconciliations.runs(paging.request());
    }

    @GetMapping("/exceptions")
    @PreAuthorize("hasAuthority('recon:read')")
    PageResult<ExceptionItem> exceptions(@RequestParam(required = false) ExceptionStatus status, @Valid Paging paging) {
        return reconciliations.exceptions(status, paging.request());
    }
}
