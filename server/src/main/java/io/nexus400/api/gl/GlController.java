package io.nexus400.api.gl;

import io.nexus400.api.web.Paging;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.query.PageResult;
import io.nexus400.query.gl.GlAccountSummary;
import io.nexus400.query.gl.GlLedger;
import io.nexus400.query.gl.GlLedgerQuery;
import io.nexus400.query.gl.GlQueries;
import io.nexus400.query.gl.GlSnapshot;
import io.nexus400.query.gl.GlSnapshotFilter;
import io.nexus400.query.gl.TrialBalance;
import io.nexus400.query.gl.TrialBalanceQuery;
import jakarta.validation.Valid;
import java.time.LocalDate;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/gl")
class GlController {

    private final GlQueries accounts;
    private final TrialBalanceQuery trialBalances;
    private final GlLedgerQuery ledgers;

    GlController(GlQueries accounts, TrialBalanceQuery trialBalances, GlLedgerQuery ledgers) {
        this.accounts = accounts;
        this.trialBalances = trialBalances;
        this.ledgers = ledgers;
    }

    @GetMapping("/accounts")
    @PreAuthorize("hasAuthority('gl:read')")
    PageResult<GlAccountSummary> accounts(@Valid Paging paging) {
        return accounts.accounts(paging.request());
    }

    @GetMapping("/trial-balance")
    @PreAuthorize("hasAuthority('gl:read')")
    TrialBalance trialBalance(@RequestParam(required = false) LocalDate businessDate, @RequestParam(required = false) String branch) {
        return trialBalances.at(businessDate, branch);
    }

    @GetMapping("/ledger/{gl}")
    @PreAuthorize("hasAuthority('gl:read')")
    GlLedger ledger(@PathVariable String gl, @RequestParam(required = false) String branch,
            @RequestParam(defaultValue = "IDR") String currency, @RequestParam(required = false) LocalDate from,
            @RequestParam(required = false) LocalDate to, @Valid Paging paging) {
        return ledgers.find(gl, branch, currency, from, to, paging.request()).orElseThrow(() -> new NxException(ErrorCode.NOT_FOUND));
    }

    /** The operator checks the balances a batch kept without reading the ledger. */
    @GetMapping("/snapshots")
    @PreAuthorize("hasAnyAuthority('gl:read', 'batch:read')")
    PageResult<GlSnapshot> snapshots(GlSnapshotFilter filter, @Valid Paging paging) {
        return accounts.snapshots(filter, paging.request());
    }
}
