package io.nexus400.api.deposit;

import io.nexus400.api.web.Paging;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.query.PageResult;
import io.nexus400.query.deposit.DepositMaturityQueries;
import io.nexus400.query.deposit.DepositMaturityReport;
import io.nexus400.query.deposit.TermDepositDetail;
import io.nexus400.query.deposit.TermDepositQueries;
import io.nexus400.query.deposit.TermDepositSummary;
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
class TermDepositController {

    private final TermDepositQueries deposits;
    private final DepositMaturityQueries maturities;

    TermDepositController(TermDepositQueries deposits, DepositMaturityQueries maturities) {
        this.deposits = deposits;
        this.maturities = maturities;
    }

    @GetMapping("/term-deposits")
    @PreAuthorize("hasAuthority('account:read')")
    PageResult<TermDepositSummary> list(@Valid Paging paging) {
        return deposits.list(paging.request());
    }

    @GetMapping("/term-deposits/{accountNo}")
    @PreAuthorize("hasAuthority('account:read')")
    TermDepositDetail deposit(@PathVariable String accountNo) {
        return deposits.find(accountNo).orElseThrow(() -> new NxException(ErrorCode.ACCOUNT_NOT_FOUND));
    }

    @GetMapping("/reports/deposit-maturity")
    @PreAuthorize("hasAuthority('report:branch')")
    DepositMaturityReport maturity(@RequestParam(required = false) @Pattern(regexp = "[0-9]{3}") String branch) {
        return maturities.report(branch);
    }
}
