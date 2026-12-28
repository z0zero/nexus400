package io.nexus400.reference.cash;

import io.nexus400.core.command.UserContext;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Money;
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

    /** Serialises till opening per user, because there is no till row to lock yet. */
    void lockOwner(String userId) {
        jdbc.sql("select user_id from app_user where user_id = ? for no key update").param(userId).query(String.class).single();
    }

    public Optional<Till> lockOpen(String userId) {
        return jdbc.sql(SELECT + "where user_id = ? and status = 'OPEN' for no key update").param(userId).query(Till.class).optional();
    }

    public Till requireOpen(UserContext user) {
        return lockOpen(user.userId()).orElseThrow(() -> new NxException(ErrorCode.TILL_NOT_OPEN));
    }

    public Till lock(String tillId) {
        return jdbc.sql(SELECT + "where till_id = ? for no key update").param(tillId).query(Till.class).single();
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

    void close(String tillId, BigDecimal counted) {
        jdbc.sql("update till set status = 'CLOSED', counted_amount = ?, closed_at = clock_timestamp() where till_id = ?")
                .params(counted, tillId)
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
