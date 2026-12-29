package io.nexus400.reference.cash;

import io.nexus400.core.command.UserContext;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Money;
import io.nexus400.reference.engine.CommandContext;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Till sessions. A till is always locked before any account. */
@Repository
public class TillStore {

    private static final String SELECT = """
            select till_id, user_id, branch_code as branch, business_date, currency, opening_amount as opening, cash_in, cash_out,
                   status = 'OPEN' as open
            from till
            """;

    private final JdbcClient jdbc;

    TillStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<Till> lockOpen(String userId) {
        return jdbc.sql(SELECT + "where user_id = ? and status = 'OPEN' for no key update").param(userId).query(Till.class).optional();
    }

    /** The open till of the maker. */
    Till requireOpen(CommandContext context) {
        return requireOpen(context, context.maker().userId(), null);
    }

    /**
     * The open till of the owner. An approved request stays with the session it was made in, even if a later one is open now.
     *
     * @param field the field that names the owner, or null when nobody was named
     */
    Till requireOpen(CommandContext context, String ownerId, String field) {
        return (context.tillId() == null ? lockOpen(ownerId) : Optional.of(lock(context.tillId())).filter(Till::open))
                .orElseThrow(() -> NxException.onField(ErrorCode.TILL_NOT_OPEN, field));
    }

    public Till lock(String tillId) {
        return jdbc.sql(SELECT + "where till_id = ? for no key update").param(tillId).query(Till.class).single();
    }

    /** Sum of the absolute differences of the sessions the user has closed on the business date. */
    BigDecimal differences(String userId, LocalDate businessDate) {
        return jdbc.sql("""
                        select coalesce(sum(abs(counted_amount - (opening_amount + cash_in - cash_out))), 0)
                        from till
                        where user_id = ? and business_date = ? and status = 'CLOSED'
                        """)
                .params(userId, businessDate)
                .query(BigDecimal.class)
                .single();
    }

    String open(UserContext user, LocalDate businessDate, String currency, BigDecimal amount) {
        return jdbc.sql("""
                        insert into till (user_id, branch_code, business_date, currency, opening_amount)
                        values (?, ?, ?, ?, ?)
                        returning till_id
                        """)
                .params(user.userId(), user.branch(), businessDate, currency, amount)
                .query(String.class)
                .single();
    }

    void close(String tillId, BigDecimal counted, String closedBy) {
        jdbc.sql("""
                        update till set status = 'CLOSED', counted_amount = ?, closed_at = clock_timestamp(), closed_by = ?
                        where till_id = ?
                        """)
                .params(counted, closedBy, tillId)
                .update();
    }

    public void move(String tillId, BigDecimal cashIn, BigDecimal cashOut) {
        jdbc.sql("update till set cash_in = cash_in + ?, cash_out = cash_out + ? where till_id = ?")
                .params(cashIn, cashOut, tillId)
                .update();
    }

    public static void requireCash(Till till, BigDecimal needed, String field) {
        if (till.expected().compareTo(needed) < 0) {
            throw new NxException(ErrorCode.TILL_INSUFFICIENT_CASH, field, "The till holds " + Money.text(till.expected()) + ".");
        }
    }
}
