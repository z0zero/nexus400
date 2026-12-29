package io.nexus400.reference.risk;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.TxnCode;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** What the rules need to know about a customer's day beyond the posting itself. The current journal is always included. */
@Repository
class RiskFacts {

    record CashDay(BigDecimal total, BigDecimal largest) {
    }

    private final JdbcClient jdbc;
    private final List<String> customerInitiated;

    RiskFacts(JdbcClient jdbc, Catalog catalog) {
        this.jdbc = jdbc;
        this.customerInitiated = catalog.txnCodes().stream().filter(TxnCode::customerInitiated).map(TxnCode::code).toList();
    }

    boolean ratedHigh(String cifNo) {
        return jdbc.sql("select risk_rating = 'HIGH' from customer where cif_no = ?").param(cifNo).query(Boolean.class).single();
    }

    /**
     * IDR cash of one kind over all accounts of the customer. The customer row is locked first, because cash for two accounts of
     * one customer can be posted at the same time and each posting would miss the other.
     */
    CashDay cashDay(String cifNo, String txnCode, LocalDate businessDate) {
        jdbc.sql("select cif_no from customer where cif_no = ? for no key update").param(cifNo).query(String.class).single();
        return jdbc.sql("""
                        select sum(l.amount) as total, max(l.amount) as largest
                        from account a
                                 join journal_line l on l.account_no = a.account_no and l.business_date = :businessDate
                                 join journal j on j.journal_no = l.journal_no and j.txn_code = :txnCode
                        where a.cif_no = :cifNo and l.currency = 'IDR'
                        """)
                .param("cifNo", cifNo)
                .param("txnCode", txnCode)
                .param("businessDate", businessDate)
                .query(CashDay.class)
                .single();
    }

    int debitJournals(String accountNo, LocalDate businessDate) {
        return jdbc.sql("""
                        select count(distinct l.journal_no)
                        from journal_line l join journal j on j.journal_no = l.journal_no
                        where l.account_no = :accountNo and l.business_date = :businessDate and l.dr_cr = 'D'
                          and j.txn_code in (:codes)
                        """)
                .param("accountNo", accountNo)
                .param("businessDate", businessDate)
                .param("codes", customerInitiated)
                .query(Integer.class)
                .single();
    }
}
