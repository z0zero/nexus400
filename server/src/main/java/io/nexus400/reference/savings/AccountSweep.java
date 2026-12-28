package io.nexus400.reference.savings;

import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountStore;
import java.util.List;
import java.util.function.Consumer;
import org.springframework.stereotype.Component;

/** Visits many accounts in ascending order, each one under its lock. */
@Component
class AccountSweep {

    /** The database accepts a limited number of parameters per statement, and a branch may hold more accounts than that. */
    private static final int PORTION = 1_000;

    private final AccountStore accounts;

    AccountSweep(AccountStore accounts) {
        this.accounts = accounts;
    }

    /** @param accountNos ascending */
    void forEach(List<String> accountNos, Consumer<Account> work) {
        for (int start = 0; start < accountNos.size(); start += PORTION) {
            accounts.lock(accountNos.subList(start, Math.min(start + PORTION, accountNos.size()))).values().forEach(work);
        }
    }
}
