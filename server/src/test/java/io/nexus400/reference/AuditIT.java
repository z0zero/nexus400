package io.nexus400.reference;

import static io.nexus400.support.Bank.OPERATOR;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.reference.batch.EmptySteps;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Every outcome leaves a record, and the end of day seals the records so that a later change would show. */
@SandboxTest
@Import(EmptySteps.class)
class AuditIT {

    /** Builds the sealed text with SQL only, independent of the code under test. */
    private static final String DIGEST = """
            select encode(sha256(convert_to(coalesce(:previous, '') || E'\n' || coalesce(string_agg(line, E'\n' order by audit_no), ''),
                                            'UTF8')), 'hex')
            from (select audit_no, concat('{', concat_ws(',',
                         '"approval_id":' || to_json(approval_id),
                         '"audit_no":' || audit_no,
                         '"branch_code":' || to_json(branch_code),
                         '"business_date":"' || business_date || '"',
                         '"channel":' || to_json(channel),
                         '"correlation_id":' || to_json(correlation_id),
                         '"error_code":' || to_json(error_code),
                         '"execution_ms":' || execution_ms,
                         '"occurred_at":"' || to_char(occurred_at, 'YYYY-MM-DD"T"HH24:MI:SS')
                             || rtrim(to_char(occurred_at, '.US'), '.0') || '+07:00"',
                         '"operation":' || to_json(operation),
                         '"outcome":' || to_json(outcome),
                         '"payload_digest":' || to_json(payload_digest),
                         '"reference":' || to_json(reference),
                         '"replayed":' || to_json(replayed),
                         '"request_key":' || to_json(request_key),
                         '"role_code":' || to_json(role_code),
                         '"user_id":' || to_json(user_id)), '}') as line
                  from v_audit where audit_no between :first and :last) records
            """;

    private record Seal(LocalDate businessDate, long recordCount, long firstAuditNo, long lastAuditNo, String digest, String previousDigest) {
    }

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private CommandResult batch(String kind, String businessDate) {
        CommandResult result = bank.execute(OPERATOR, Operation.BATCH_RUN, Map.of("kind", kind, "businessDate", businessDate));
        assertCompleted(result);
        return result;
    }

    private List<String> records(String requestKey) {
        return jdbc.sql("""
                        select concat_ws(' ', outcome, replayed, coalesce(reference, '-'), coalesce(error_code, '-'), correlation_id)
                        from v_audit where request_key = ? order by audit_no
                        """).param(requestKey).query(String.class).list();
    }

    private List<Seal> seals() {
        return jdbc.sql("select * from audit_seal order by business_date").query(Seal.class).list();
    }

    private String recomputed(Seal seal) {
        return jdbc.sql(DIGEST).param("previous", seal.previousDigest()).param("first", seal.firstAuditNo()).param("last", seal.lastAuditNo())
                .query(String.class).single();
    }

    @Test
    void refusalsPostingsAndReplaysAreAllRecorded() throws Exception {
        String key = Bank.newKey();
        Map<String, String> payload = Bank.transferPayload("001400000001", "001400000002", "1.00");
        assertRefused(bank.execute(TELLER, Operation.TRANSFER_INTERNAL, key, Map.of("fromAccountNo", "x", "toAccountNo", "y", "amount", "1.00")),
                ErrorCode.ACCOUNT_NOT_FOUND);
        CommandResult posted = bank.execute(TELLER, Operation.TRANSFER_INTERNAL, key, payload);
        assertPosted(bank.execute(TELLER, Operation.TRANSFER_INTERNAL, key, payload));

        assertThat(records(key)).satisfiesExactly(
                refused -> assertThat(refused).startsWith("REJECTED N - NX").endsWith(" test"),
                first -> assertThat(first).isEqualTo("POSTED N " + posted.reference() + " - test"),
                replay -> assertThat(replay).isEqualTo("POSTED Y " + posted.reference() + " - test"));
        byte[] received = """
                {"amount":"1.00","fromAccountNo":"001400000001","toAccountNo":"001400000002"}""".getBytes(StandardCharsets.UTF_8);
        assertThat(jdbc.sql("select distinct payload_digest from v_audit where request_key = ? and outcome = 'POSTED'").param(key)
                .query(String.class).list())
                .containsExactly(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(received)));
    }

    @Test
    void eachSealCoversEverythingSinceTheOneBefore() {
        bank.transfer("001400000001", "001400000002", "1.00");
        assertRefused(bank.transfer("001400000001", "001400000001", "1.00"), ErrorCode.SAME_ACCOUNT);
        assertPosted(bank.execute(TELLER, Operation.TILL_CLOSE, Map.of("countedAmount", "100000000.00")));
        batch("EOD", "2026-01-30");
        batch("EOM", "2026-01-30");
        batch("SOD", "2026-02-02");
        bank.transfer("001400000001", "001400000002", "1.00");
        batch("EOD", "2026-02-02");

        List<Seal> seals = seals();
        assertThat(seals).hasSize(2);
        assertThat(seals.getFirst().previousDigest()).isNull();
        assertThat(seals.getFirst().firstAuditNo()).isEqualTo(1);
        assertThat(seals.getLast().previousDigest()).isEqualTo(seals.getFirst().digest());
        assertThat(seals.getLast().firstAuditNo()).isEqualTo(seals.getFirst().lastAuditNo() + 1);
        assertThat(seals).allSatisfy(seal -> assertThat(seal.digest()).isEqualTo(recomputed(seal)));
        assertThat(jdbc.sql("select max(audit_no) from v_audit").query(Long.class).single()).isGreaterThan(seals.getLast().lastAuditNo());
    }

    @Test
    void noRecordSlipsBehindASealWhileCommandsKeepComing() throws Exception {
        assertPosted(bank.execute(TELLER, Operation.TILL_CLOSE, Map.of("countedAmount", "100000000.00")));
        Together.run(9, number -> number == 0 ? List.of(batch("EOD", "2026-01-30"))
                : Stream.generate(() -> bank.transfer("001400000001", "001400000001", "1.00")).limit(60).toList());
        Seal seal = seals().getFirst();
        assertThat(seal.digest()).isEqualTo(recomputed(seal));
        assertThat(jdbc.sql("select count(*) from v_audit where audit_no <= ?").param(seal.lastAuditNo()).query(Long.class).single())
                .isEqualTo(seal.recordCount());
    }
}
