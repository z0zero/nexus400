package io.nexus400.api.audit;

import static io.nexus400.support.Bank.OPERATOR;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertPosted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.Operation;
import io.nexus400.reference.batch.EmptySteps;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.Items;
import io.nexus400.support.SandboxTest;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;

@SandboxTest
@Import(EmptySteps.class)
class AuditApiIT {

    private static final String AUDIT = "/api/v1/audit";
    private static final String SEALS = "/api/v1/audit/seals";
    private static final String AUDITOR = "AUDITOR01";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private Api.Answer records(String name, String value) {
        return api.get(AUDITOR, AUDIT, request -> request.param(name, value)).expect(200);
    }

    @Test
    void everyOutcomeAndRepetitionIsListedNewestFirst() {
        String key = Bank.newKey();
        Map<String, String> payload = Bank.transferPayload("001400000001", "001400000002", "500000.00");
        String reference = bank.execute(TELLER, Operation.TRANSFER_INTERNAL, key, payload).reference();
        bank.execute(TELLER, Operation.TRANSFER_INTERNAL, key, payload);
        bank.transfer("001400000001", "001499999999", "1.00");

        Api.Answer all = api.get(AUDITOR, AUDIT).expect(200);
        assertThat(Items.of(all, "outcome")).containsExactly("REJECTED", "POSTED", "POSTED");
        assertThat(Items.of(all, "replayed")).containsExactly("false", "true", "false");
        assertThat(all.text("/items/0/errorCode")).isEqualTo("NXB1102");
        assertThat(all.text("/items/1/reference")).isEqualTo(reference);
        assertThat(all.text("/items/2/requestKey")).isEqualTo(key);
        assertThat(all.text("/items/2/role")).isEqualTo("TELLER");
        assertThat(all.text("/items/2/branch")).isEqualTo("001");
        assertThat(Items.of(records("size", "1"), "outcome")).containsExactly("REJECTED");
    }

    @Test
    void recordsAreFoundByDateUserOperationAndOutcome() {
        bank.transfer("001400000001", "001400000002", "500000.00");
        bank.transfer("001400000001", "001499999999", "1.00");
        bank.execute(OPERATOR, Operation.RECONCILE, Map.of());

        assertThat(Items.of(records("user", OPERATOR), "operation")).containsExactly("RECONCILE");
        assertThat(Items.of(records("operation", "TRANSFER_INTERNAL"), "userId")).containsExactly(TELLER, TELLER);
        assertThat(Items.of(records("outcome", "REJECTED"), "operation")).containsExactly("TRANSFER_INTERNAL");
        assertThat(Items.of(records("from", "2026-01-30"), "auditNo")).hasSize(3);
        assertThat(Items.of(records("to", "2026-01-30"), "auditNo")).hasSize(3);
        assertThat(Items.of(records("from", "2026-01-31"), "auditNo")).isEmpty();
        assertThat(Items.of(records("to", "2026-01-29"), "auditNo")).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"from, 2026", "to, 2026-02-30", "user, '%'", "operation, TRANSFER", "outcome, posted"})
    void aBadParameterIsNamed(String name, String value) {
        assertThat(api.get(AUDITOR, AUDIT, request -> request.param(name, value)).expectError(400, "VALIDATION_FAILED").text("/error/field"))
                .isEqualTo(name);
    }

    @Test
    void anUnknownChannelIsRecordedAsNone() {
        for (String channel : List.of("MOBILE", "FAX")) {
            api.command(TELLER, "transfer-internal", request -> request.header("Idempotency-Key", Bank.newKey())
                    .header("X-Nexus-Channel", channel).content("{}")).expectError(400, "VALIDATION_FAILED");
        }
        assertThat(Items.of(api.get(AUDITOR, AUDIT).expect(200), "channel")).containsExactly("NONE", "MOBILE");
    }

    @Test
    void theSealOfADayChainsToTheOneBefore() {
        assertThat(api.get(AUDITOR, SEALS).expect(200).body().required("items")).isEmpty();
        assertPosted(bank.execute(TELLER, Operation.TILL_CLOSE, Map.of("countedAmount", "100000000.00")));
        batch("EOD", "2026-01-30");
        batch("EOM", "2026-01-30");
        batch("SOD", "2026-02-02");
        batch("EOD", "2026-02-02");

        Api.Answer seals = api.get(AUDITOR, SEALS).expect(200);
        assertThat(Items.of(seals, "businessDate")).containsExactly("2026-02-02", "2026-01-30");
        assertThat(seals.text("/items/0/previousDigest")).isEqualTo(seals.text("/items/1/digest"));
        assertThat(seals.body().at("/items/1/previousDigest").isNull()).isTrue();
        assertThat(seals.body().at("/items/0/firstAuditNo").longValue()).isEqualTo(seals.body().at("/items/1/lastAuditNo").longValue() + 1);
    }

    private void batch(String kind, String businessDate) {
        assertCompleted(bank.execute(OPERATOR, Operation.BATCH_RUN, Map.of("kind", kind, "businessDate", businessDate)));
    }

    @Test
    void theTrailIsForAuditorsOnly() {
        api.get("ADMIN01", AUDIT).expectError(403, "FORBIDDEN");
        api.get(OPERATOR, SEALS).expectError(403, "FORBIDDEN");
    }
}
