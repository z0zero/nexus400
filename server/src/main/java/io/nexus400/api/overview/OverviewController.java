package io.nexus400.api.overview;

import io.nexus400.query.CodePatterns;
import io.nexus400.query.overview.Overview;
import io.nexus400.query.overview.OverviewQueries;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Pattern;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
class OverviewController {

    private final OverviewQueries overviews;

    OverviewController(OverviewQueries overviews) {
        this.overviews = overviews;
    }

    @GetMapping("/api/v1/overview")
    @PreAuthorize("hasAuthority('journal:read')")
    Overview overview(@RequestParam(required = false) @Pattern(regexp = CodePatterns.BRANCH) String branch,
            @RequestParam(defaultValue = "10") @Min(1) @Max(60) int days) {
        return overviews.overview(branch, days);
    }
}
