package io.nexus400.api.audit;

import io.nexus400.api.web.Paging;
import io.nexus400.query.PageResult;
import io.nexus400.query.audit.AuditFilter;
import io.nexus400.query.audit.AuditQueries;
import io.nexus400.query.audit.AuditRecord;
import io.nexus400.query.audit.AuditSeal;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/audit")
class AuditController {

    private final AuditQueries audit;

    AuditController(AuditQueries audit) {
        this.audit = audit;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('audit:read')")
    PageResult<AuditRecord> records(@Valid AuditFilter filter, @Valid Paging paging) {
        return audit.records(filter, paging.request());
    }

    @GetMapping("/seals")
    @PreAuthorize("hasAuthority('audit:read')")
    PageResult<AuditSeal> seals(@Valid Paging paging) {
        return audit.seals(paging.request());
    }
}
