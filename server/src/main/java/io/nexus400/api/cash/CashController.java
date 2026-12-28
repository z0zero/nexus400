package io.nexus400.api.cash;

import io.nexus400.api.web.Paging;
import io.nexus400.core.command.UserContext;
import io.nexus400.query.CodePatterns;
import io.nexus400.query.PageResult;
import io.nexus400.query.cash.BranchCash;
import io.nexus400.query.cash.CashQueries;
import io.nexus400.query.cash.Till;
import io.nexus400.query.cash.TillFilter;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Pattern;
import java.time.LocalDate;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
class CashController {

    private final CashQueries cash;

    CashController(CashQueries cash) {
        this.cash = cash;
    }

    /** A teller sees only their own tills, whichever user the request names. */
    @GetMapping("/api/v1/tills")
    @PreAuthorize("hasAnyAuthority('till:read', 'till:operate')")
    PageResult<Till> tills(@Valid TillFilter filter, @Valid Paging paging, @AuthenticationPrincipal UserContext user) {
        return cash.tills(user.role().permits("till:read") ? filter : filter.ownedBy(user.userId()), paging.request());
    }

    @GetMapping("/api/v1/reports/branch-cash")
    @PreAuthorize("hasAuthority('report:branch')")
    BranchCash branchCash(@RequestParam(required = false) LocalDate businessDate,
            @RequestParam(required = false) @Pattern(regexp = CodePatterns.BRANCH) String branch) {
        return cash.branchCash(businessDate, branch);
    }
}
