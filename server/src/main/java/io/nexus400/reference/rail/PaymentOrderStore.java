package io.nexus400.reference.rail;

import io.nexus400.reference.ledger.Posting;
import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Outgoing payments. An order is locked before any vault, till or account. */
@Repository
public class PaymentOrderStore {

    /** An order at the moment its outgoing journal is posted. */
    public record NewOrder(String rail, String accountNo, String toBank, String toAccountNo, String beneficiaryName, BigDecimal amount,
            BigDecimal fee, String maker) {
    }

    private static final String SELECT = """
            select o.order_id, o.rail, o.account_no, o.to_account_no, o.beneficiary_name, o.amount, o.status, o.maker,
                   j.reference, s.reference as settlement_reference
            from payment_order o
                     join journal j on j.journal_no = o.journal_no
                     left join journal s on s.journal_no = o.settlement_journal_no
            """;

    private final JdbcClient jdbc;

    PaymentOrderStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public String insert(NewOrder order, Posting outgoing) {
        return jdbc.sql("""
                        insert into payment_order (rail, account_no, to_bank, to_account_no, beneficiary_name, amount, fee, maker, journal_no,
                                                   business_date)
                        values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        returning order_id
                        """)
                .params(order.rail(), order.accountNo(), order.toBank(), order.toAccountNo(), order.beneficiaryName(), order.amount(),
                        order.fee(), order.maker(), outgoing.journalNo(), outgoing.header().businessDate())
                .query(String.class)
                .single();
    }

    public Optional<PaymentOrder> find(String orderId) {
        return jdbc.sql(SELECT + "where o.order_id = ?").param(orderId).query(PaymentOrder.class).optional();
    }

    /** The lock comes first and the values are read after it, because a lock that had to wait re-reads the order only. */
    public Optional<PaymentOrder> lock(String orderId) {
        jdbc.sql("select order_id from payment_order where order_id = ? for no key update").param(orderId).query(String.class).optional();
        return find(orderId);
    }

    /** @param status SETTLED or REJECTED */
    void close(String orderId, PaymentOrder.Status status, Posting settlement) {
        jdbc.sql("update payment_order set status = ?, settlement_journal_no = ?, resolved_at = clock_timestamp() where order_id = ?")
                .params(status.name(), settlement.journalNo(), orderId)
                .update();
    }

    void markInDoubt(String orderId) {
        jdbc.sql("update payment_order set status = 'IN_DOUBT' where order_id = ?").param(orderId).update();
    }

    void remember(String orderId, RailAnswer answer) {
        jdbc.sql("update payment_order set adapter_message = ? where order_id = ?").params(answer.message(), orderId).update();
    }

    List<PaymentOrder> lockUnanswered() {
        jdbc.sql("select order_id from payment_order where status = 'SENT' order by order_id for no key update").query(String.class).list();
        return jdbc.sql(SELECT + "where o.status = 'SENT' order by o.order_id").query(PaymentOrder.class).list();
    }
}
