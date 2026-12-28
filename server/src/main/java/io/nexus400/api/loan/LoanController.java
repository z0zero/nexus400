package io.nexus400.api.loan;

import io.nexus400.api.web.Paging;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.query.PageResult;
import io.nexus400.query.loan.LoanDetail;
import io.nexus400.query.loan.LoanPortfolioQueries;
import io.nexus400.query.loan.LoanPortfolioReport;
import io.nexus400.query.loan.LoanQueries;
import io.nexus400.query.loan.LoanSummary;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Pattern;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
class LoanController {

    private final LoanQueries loans;
    private final LoanPortfolioQueries portfolio;

    LoanController(LoanQueries loans, LoanPortfolioQueries portfolio) {
        this.loans = loans;
        this.portfolio = portfolio;
    }

    @GetMapping("/loans")
    @PreAuthorize("hasAnyAuthority('loan:read', 'loan:repay')")
    PageResult<LoanSummary> list(@Valid Paging paging) {
        return loans.list(paging.request());
    }

    @GetMapping("/loans/{accountNo}")
    @PreAuthorize("hasAnyAuthority('loan:read', 'loan:repay')")
    LoanDetail loan(@PathVariable String accountNo) {
        return loans.find(accountNo).orElseThrow(() -> new NxException(ErrorCode.ACCOUNT_NOT_FOUND));
    }

    @GetMapping("/reports/loan-portfolio")
    @PreAuthorize("hasAuthority('report:branch')")
    LoanPortfolioReport portfolio(@RequestParam(required = false) @Pattern(regexp = "[0-9]{3}") String branch) {
        return portfolio.report(branch);
    }
}
