package io.nexus400.api.risk;

import io.nexus400.api.web.Paging;
import io.nexus400.query.PageResult;
import io.nexus400.query.risk.RiskFlag;
import io.nexus400.query.risk.RiskFlagStatus;
import io.nexus400.query.risk.RiskQueries;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
class RiskController {

    private final RiskQueries risks;

    RiskController(RiskQueries risks) {
        this.risks = risks;
    }

    @GetMapping("/api/v1/risk/flags")
    @PreAuthorize("hasAuthority('risk:read')")
    PageResult<RiskFlag> flags(@RequestParam(required = false) RiskFlagStatus status, @Valid Paging paging) {
        return risks.flags(status, paging.request());
    }
}
