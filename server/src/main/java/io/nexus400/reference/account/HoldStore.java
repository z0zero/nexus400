package io.nexus400.reference.account;

import java.math.BigDecimal;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Reserved money. A hold is protected by the lock of its account. */
@Repository
class HoldStore {

    private final JdbcClient jdbc;

    HoldStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    String place(String accountNo, BigDecimal amount, String reason, String userId) {
        return jdbc.sql("insert into account_hold (account_no, amount, reason, placed_by) values (?, ?, ?, ?) returning hold_id")
                .params(accountNo, amount, reason, userId)
                .query(String.class)
                .single();
    }

    /** The account of an active hold. */
    Optional<String> findAccount(String holdId) {
        return jdbc.sql("select account_no from account_hold where hold_id = ? and status = 'ACTIVE'").param(holdId)
                .query(String.class).optional();
    }

    void release(String holdId, String userId) {
        jdbc.sql("update account_hold set status = 'RELEASED', released_by = ?, released_at = clock_timestamp() where hold_id = ?")
                .params(userId, holdId)
                .update();
    }
}
