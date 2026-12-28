package io.nexus400.api.account;

import io.nexus400.api.web.Paging;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.query.PageResult;
import io.nexus400.query.account.AccountDetail;
import io.nexus400.query.account.AccountFilter;
import io.nexus400.query.account.AccountQueries;
import io.nexus400.query.account.AccountStatement;
import io.nexus400.query.account.AccountSummary;
import io.nexus400.query.account.Hold;
import jakarta.validation.Valid;
import java.time.LocalDate;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/accounts")
class AccountController {

    private final AccountQueries accounts;

    AccountController(AccountQueries accounts) {
        this.accounts = accounts;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('account:read')")
    PageResult<AccountSummary> search(@Valid AccountFilter filter, @Valid Paging paging) {
        return accounts.search(filter, paging.request());
    }

    @GetMapping("/{accountNo}")
    @PreAuthorize("hasAuthority('account:read')")
    AccountDetail account(@PathVariable String accountNo) {
        return accounts.find(accountNo).orElseThrow(AccountController::notFound);
    }

    @GetMapping("/{accountNo}/statement")
    @PreAuthorize("hasAuthority('account:read')")
    AccountStatement statement(@PathVariable String accountNo, @RequestParam(required = false) LocalDate from,
            @RequestParam(required = false) LocalDate to) {
        return accounts.statement(accountNo, from, to).orElseThrow(AccountController::notFound);
    }

    @GetMapping("/{accountNo}/holds")
    @PreAuthorize("hasAuthority('account:read')")
    PageResult<Hold> holds(@PathVariable String accountNo, @Valid Paging paging) {
        return accounts.holds(accountNo, paging.request()).orElseThrow(AccountController::notFound);
    }

    private static NxException notFound() {
        return new NxException(ErrorCode.ACCOUNT_NOT_FOUND);
    }
}
