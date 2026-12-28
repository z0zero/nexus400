package io.nexus400.reference.ledger;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Account rows under lock. Every balance decision in the engine starts here. */
@Repository
public class AccountStore {

    private record HoldTotal(String accountNo, BigDecimal amount) {
    }

    private final JdbcClient jdbc;
    private final JdbcTemplate batch;

    AccountStore(JdbcClient jdbc, JdbcTemplate batch) {
        this.jdbc = jdbc;
        this.batch = batch;
    }

    public Map<String, Account> lock(String... accountNos) {
        return lock(Arrays.asList(accountNos));
    }

    /**
     * Locks the accounts in ascending order and returns those that exist, keyed by number. Repeating the call in the same
     * transaction is harmless and returns the current balances.
     *
     * <p>Holds are read by a second statement on purpose: a statement that had to wait for a row lock re-reads that row only,
     * so a hold placed by the transaction it waited for would be missed. NO KEY UPDATE still lets unrelated inserts reference
     * the account.
     */
    public Map<String, Account> lock(Collection<String> accountNos) {
        Map<String, Account> locked = new TreeMap<>();
        if (accountNos.isEmpty()) {
            return locked;
        }
        jdbc.sql("""
                        select a.account_no, a.cif_no, a.branch_code as branch, a.product_code, p.kind, a.control_gl, a.currency,
                               a.status, a.restriction, a.ledger_balance as ledger, 0.00 as holds, p.min_balance,
                               a.accrued_interest, a.accrued_posted, a.opened_on, a.last_customer_txn_on, a.reactivated_on
                        from account a join product p on p.code = a.product_code
                        where a.account_no in (:numbers)
                        order by a.account_no
                        for no key update of a
                        """)
                .param("numbers", accountNos)
                .query(Account.class)
                .list()
                .forEach(account -> locked.put(account.accountNo(), account));
        activeHolds(accountNos).forEach(hold ->
                locked.computeIfPresent(hold.accountNo(), (number, account) -> account.withHolds(hold.amount())));
        return locked;
    }

    private List<HoldTotal> activeHolds(Collection<String> accountNos) {
        return jdbc.sql("""
                        select account_no, sum(amount) as amount
                        from account_hold
                        where account_no in (:numbers) and status = 'ACTIVE'
                        group by account_no
                        """)
                .param("numbers", accountNos)
                .query(HoldTotal.class)
                .list();
    }

    void saveBalances(Map<String, BigDecimal> balances) {
        batch.batchUpdate("update account set ledger_balance = ? where account_no = ?",
                balances.entrySet().stream().map(balance -> new Object[] {balance.getValue(), balance.getKey()}).toList());
    }

    void saveCustomerActivity(Collection<String> accountNos, LocalDate businessDate) {
        batch.batchUpdate("update account set last_customer_txn_on = ? where account_no = ?",
                accountNos.stream().map(accountNo -> new Object[] {businessDate, accountNo}).toList());
    }
}
