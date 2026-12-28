package io.nexus400.reference.risk;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Decisions on risk flags. The flags themselves are written by {@link RiskMonitor} together with the posting. */
@Repository
class RiskFlagStore {

    private final JdbcClient jdbc;

    RiskFlagStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Locks an open flag until the transaction ends. Unknown and disposed flags give false. */
    boolean lockOpen(String flagId) {
        return jdbc.sql("select flag_id from risk_flag where flag_id = ? and status = 'OPEN' for no key update")
                .param(flagId)
                .query(String.class)
                .optional()
                .isPresent();
    }

    void dispose(String flagId, String disposition, String userId, String note) {
        jdbc.sql("""
                        update risk_flag
                        set status = ?, disposed_by = ?, disposed_at = clock_timestamp(), disposition_note = ?
                        where flag_id = ?
                        """)
                .params(disposition, userId, note, flagId)
                .update();
    }
}
