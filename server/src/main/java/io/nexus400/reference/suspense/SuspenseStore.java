package io.nexus400.reference.suspense;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.reference.ledger.Posting;
import java.math.BigDecimal;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Suspense items. An item is locked before any vault, till or account. */
@Repository
public class SuspenseStore {

    /** @param reason symbol of the error that kept the money from its account */
    public record NewItem(String rail, String toAccountNo, BigDecimal amount, String currency, ErrorCode reason, String senderBank,
            String senderName) {
    }

    private final JdbcClient jdbc;

    SuspenseStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public String insert(NewItem item, Posting parked) {
        return jdbc.sql("""
                        insert into suspense_item (rail, to_account_no, amount, currency, reason, sender_bank, sender_name, journal_no,
                                                   business_date)
                        values (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        returning suspense_id
                        """)
                .params(item.rail(), item.toAccountNo(), item.amount(), item.currency(), item.reason().name(), item.senderBank(),
                        item.senderName(), parked.journalNo(), parked.header().businessDate())
                .query(String.class)
                .single();
    }

    /** A resolved item counts as missing. */
    public Optional<SuspenseItem> lockOpen(String suspenseId) {
        return jdbc.sql("""
                        select i.suspense_id, i.rail, i.amount, i.sender_name, j.reference
                        from suspense_item i join journal j on j.journal_no = i.journal_no
                        where i.suspense_id = ? and i.status = 'OPEN'
                        for no key update of i
                        """)
                .param(suspenseId)
                .query(SuspenseItem.class)
                .optional();
    }

    public void resolve(String suspenseId, Posting resolution) {
        jdbc.sql("""
                        update suspense_item set status = 'RESOLVED', resolution_journal_no = ?, resolved_at = clock_timestamp()
                        where suspense_id = ?
                        """)
                .params(resolution.journalNo(), suspenseId)
                .update();
    }
}
