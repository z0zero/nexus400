package io.nexus400.reference.account;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.ledger.Account;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** What still depends on an account. Everything listed here is created under the lock of the account. */
@Repository
class AccountObligations {

    private static final String FIND = """
            select 'a linked term deposit' from term_deposit where linked_account_no = :accountNo and status = 'ACTIVE'
            union all
            select 'a loan' from loan where settlement_account_no = :accountNo and status = 'ACTIVE'
            union all
            select 'a virtual account' from virtual_account where account_no = :accountNo and status = 'ACTIVE'
            union all
            select 'an unfinished payment' from payment_order where account_no = :accountNo and status in ('SENT', 'IN_DOUBT')
            """;

    private final JdbcClient jdbc;

    AccountObligations(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    void requireNone(Account account, String field) {
        if (account.holds().signum() != 0) {
            throw dependsOnIt("a hold", field);
        }
        jdbc.sql(FIND).param("accountNo", account.accountNo()).query(String.class).stream().findFirst().ifPresent(dependent -> {
            throw dependsOnIt(dependent, field);
        });
    }

    private static NxException dependsOnIt(String dependent, String field) {
        return new NxException(ErrorCode.BALANCE_NOT_ZERO, field, "The account still has " + dependent + ".");
    }
}
