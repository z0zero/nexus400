package io.nexus400.reference.ledger;

import io.nexus400.core.command.Channel;
import io.nexus400.core.money.Money;
import io.nexus400.reference.platform.NamedLocks;
import java.math.BigDecimal;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.BatchPreparedStatementSetter;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Append-only access to journals. */
@Repository
public class JournalStore {

    private record Stored(long journalNo, String reference, String txnCode, LocalDate businessDate, String originBranch, String channel,
            String maker, String checker, String requestKey, String approvalId, String correlationId, String tillId) {

        JournalHeader header() {
            return new JournalHeader(businessDate, originBranch, Channel.find(channel).orElseThrow(), maker, checker, requestKey, approvalId,
                    correlationId);
        }
    }

    private final JdbcClient jdbc;
    private final JdbcTemplate batch;
    private final NamedLocks locks;

    JournalStore(JdbcClient jdbc, JdbcTemplate batch, NamedLocks locks) {
        this.jdbc = jdbc;
        this.batch = batch;
        this.locks = locks;
    }

    long nextJournalNo() {
        return jdbc.sql("select nextval('journal_no_seq')").query(Long.class).single();
    }

    /** Writes the header and returns the reference. */
    String insertHeader(long journalNo, JournalHeader header, JournalDraft draft, List<JournalLine> lines) {
        JournalAmount headline = JournalAmount.of(lines);
        return jdbc.sql("""
                        insert into journal (journal_no, txn_code, business_date, value_date, origin_branch, channel, maker, checker,
                                             narrative, request_key, approval_id, correlation_id, reversal_of, till_id, amount,
                                             currency, line_count)
                        values (:journalNo, :txnCode, :businessDate, :businessDate, :originBranch, :channel, :maker, :checker,
                                :narrative, :requestKey, :approvalId, :correlationId, :reversalOf, :tillId, :amount,
                                :currency, :lineCount)
                        returning reference
                        """)
                .param("journalNo", journalNo)
                .param("txnCode", draft.txnCode().code())
                .param("businessDate", header.businessDate())
                .param("originBranch", header.originBranch())
                .param("channel", header.channel().code())
                .param("maker", header.maker())
                .param("checker", header.checker())
                .param("narrative", draft.narrative())
                .param("requestKey", header.requestKey())
                .param("approvalId", header.approvalId())
                .param("correlationId", header.correlationId())
                .param("reversalOf", draft.reversalOf())
                .param("tillId", draft.tillId())
                .param("amount", headline.amount())
                .param("currency", headline.currency())
                .param("lineCount", lines.size())
                .query(String.class)
                .single();
    }

    /** @param balancesAfter ledger balance after each line, null for lines without an account */
    void insertLines(long journalNo, LocalDate businessDate, List<JournalLine> lines, List<BigDecimal> balancesAfter) {
        batch.batchUpdate("""
                insert into journal_line (journal_no, line_no, business_date, branch_code, gl_code, account_no, currency, dr_cr,
                                          amount, balance_after)
                values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, new BatchPreparedStatementSetter() {
            @Override
            public void setValues(PreparedStatement statement, int index) throws SQLException {
                JournalLine line = lines.get(index);
                statement.setLong(1, journalNo);
                statement.setInt(2, index + 1);
                statement.setObject(3, businessDate);
                statement.setString(4, line.branch());
                statement.setString(5, line.gl());
                statement.setString(6, line.accountNo());
                statement.setString(7, line.currency());
                statement.setString(8, line.side().name());
                statement.setBigDecimal(9, Money.normalise(line.amount()));
                statement.setBigDecimal(10, balancesAfter.get(index));
            }

            @Override
            public int getBatchSize() {
                return lines.size();
            }
        });
    }

    /** Locks and reads a journal, so that two reversals of the same journal cannot both see it as open. */
    public Optional<PostedJournal> lock(String reference) {
        locks.take("journal", reference);
        return jdbc.sql("""
                        select journal_no, reference, txn_code, business_date, origin_branch, channel, maker, checker, request_key,
                               approval_id, correlation_id, till_id
                        from journal
                        where reference = ?
                        """)
                .param(reference)
                .query(Stored.class)
                .optional()
                .map(journal -> new PostedJournal(journal.journalNo(), journal.reference(), journal.txnCode(), journal.header(),
                        journal.tillId(), isReversed(journal.journalNo()), lines(journal.journalNo())));
    }

    private boolean isReversed(long journalNo) {
        return jdbc.sql("select exists (select 1 from journal where reversal_of = ?)").param(journalNo).query(Boolean.class).single();
    }

    private List<JournalLine> lines(long journalNo) {
        return jdbc.sql("""
                        select branch_code as branch, gl_code as gl, account_no, currency, dr_cr as side, amount, false as fee
                        from journal_line
                        where journal_no = ?
                        order by line_no
                        """)
                .param(journalNo)
                .query(JournalLine.class)
                .list();
    }
}
