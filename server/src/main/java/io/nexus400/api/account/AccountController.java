package io.nexus400.api.account;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.query.account.AccountDetail;
import io.nexus400.query.account.AccountQueries;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@RestController
class AccountController {

    private final AccountQueries accounts;

    AccountController(AccountQueries accounts) {
        this.accounts = accounts;
    }

    @GetMapping("/api/v1/accounts/{accountNo}")
    @PreAuthorize("hasAuthority('account:read')")
    AccountDetail account(@PathVariable String accountNo) {
        return accounts.find(accountNo).orElseThrow(() -> new NxException(ErrorCode.ACCOUNT_NOT_FOUND));
    }
}
