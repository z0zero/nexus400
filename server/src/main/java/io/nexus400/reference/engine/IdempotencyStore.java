package io.nexus400.reference.engine;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.json.JsonMapper;

/** Results by request key, written in the transaction of the effect they describe. */
@Repository
class IdempotencyStore {

    private record Entry(String fingerprint, String result) {
    }

    private final JdbcClient jdbc;
    private final JsonMapper mapper;

    IdempotencyStore(JdbcClient jdbc, JsonMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    /**
     * Makes concurrent requests with the same key wait until this transaction ends. An advisory lock is used because a
     * refused command must leave no row behind. A hash collision only makes two unrelated keys take turns.
     */
    void lock(String requestKey) {
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended(?, 0))").param(requestKey).query((row, number) -> requestKey).single();
    }

    /** Returns the stored result of the same command, or refuses when the key belongs to a different one. */
    Optional<CommandResult> find(AcceptedCommand command) {
        return jdbc.sql("select fingerprint, result from idempotency_record where request_key = ?")
                .param(command.request().requestKey())
                .query(Entry.class)
                .optional()
                .map(entry -> {
                    if (!entry.fingerprint().equals(command.fingerprint())) {
                        throw NxException.onField(ErrorCode.IDEMPOTENCY_KEY_REUSED, "requestKey");
                    }
                    return mapper.readValue(entry.result(), CommandResult.class);
                });
    }

    void save(AcceptedCommand command, CommandResult result) {
        jdbc.sql("""
                        insert into idempotency_record (request_key, fingerprint, user_id, operation, channel, business_date, result)
                        values (?, ?, ?, ?, ?, ?, ?)
                        """)
                .params(result.requestKey(), command.fingerprint(), command.request().user().userId(), result.operation().name(),
                        command.request().channel().code(), result.businessDate(), mapper.writeValueAsString(result))
                .update();
    }

    /** Takes the stored result for a follow-up. A command also has its request before the business day, so the two cannot block each other. */
    void hold(String requestKey) {
        jdbc.sql("select 1 from idempotency_record where request_key = ? for update").param(requestKey).query((row, number) -> number).optional();
    }

    /** Stores the final result after a follow-up, such as the answer of a payment rail. */
    void replace(CommandResult result) {
        jdbc.sql("update idempotency_record set result = ? where request_key = ?")
                .params(mapper.writeValueAsString(result), result.requestKey())
                .update();
    }
}
