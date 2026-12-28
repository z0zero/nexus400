package io.nexus400.reference.savings;

import io.nexus400.reference.batch.BatchStep.Part;
import java.time.LocalDate;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Finds the savings and giro accounts that earn interest. The daily record of an account marks its accrual as done. */
@Repository
class SavingsAccrualStore {

    private static final String EARNING_ACCOUNTS = """
            from account a join product p on p.code = a.product_code
            where p.kind in ('SAVINGS', 'GIRO') and a.status <> 'CLOSED' and a.ledger_balance > 0
            """;

    private final JdbcClient jdbc;

    SavingsAccrualStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    List<Part> groups() {
        return jdbc.sql("select distinct a.branch_code as branch, a.currency " + EARNING_ACCOUNTS + " order by branch, currency")
                .query(Part.class)
                .list();
    }

    /** Accounts of the group that have no interest for the date yet, ascending. */
    List<String> outstanding(Part group, LocalDate date) {
        return jdbc.sql("select a.account_no " + EARNING_ACCOUNTS + """
                          and a.branch_code = ? and a.currency = ?
                          and not exists (select 1 from interest_accrual i where i.account_no = a.account_no and i.accrual_date = ?)
                        order by a.account_no
                        """)
                .params(group.branch(), group.currency(), date)
                .query(String.class)
                .list();
    }
}
