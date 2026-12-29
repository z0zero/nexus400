package io.nexus400.api;

import static io.nexus400.support.Bank.HEAD_TELLER;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.transferPayload;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

@SandboxTest
@ExtendWith(OutputCaptureExtension.class)
class CommandApiIT {

    private static final Map<String, String> TRANSFER = transferPayload("001400000001", "001400000002", "500000.00");

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    private final String key = Bank.newKey();

    @BeforeEach
    void reset() {
        bank.reset();
    }

    @Test
    void aTransferIsPostedReversedAndReconciled() {
        Api.Answer posted = api.command(TELLER, "transfer-internal", key, TRANSFER).expect(200);
        assertThat(posted.text("/status")).isEqualTo("POSTED");
        assertThat(posted.text("/reference")).isEqualTo("NX40019");
        assertThat(posted.text("/executionMode")).isEqualTo("REFERENCE");

        Api.Answer pending = api.command(TELLER, "reversal", Bank.newKey(), Map.of("reference", "NX40019", "reason", "Wrong account"))
                .expect(202);
        api.command(HEAD_TELLER, "approve", Bank.newKey(), Map.of("approvalId", pending.text("/approvalId"))).expect(200);
        api.command("OPER01", "reconcile", Bank.newKey(), Map.of()).expect(200);
        assertThat(bank.ledger("001400000001")).isEqualTo("12500000.00");
    }

    @Test
    void refusalsCarryStatusSymbolAndLocalisedText() {
        Api.Answer refused = api.command(TELLER, "transfer-internal", request -> request.header("Idempotency-Key", key)
                .header("Accept-Language", "id").content("""
                        {"fromAccountNo":"001400000001","toAccountNo":"001400000002","amount":"20000000.00"}""")).expectError(422,
                "INSUFFICIENT_FUNDS");
        assertThat(refused.text("/status")).isEqualTo("REJECTED");
        assertThat(refused.text("/error/message")).containsIgnoringCase("saldo");
        api.command("AUDITOR01", "transfer-internal", key, TRANSFER).expectError(403, "FORBIDDEN");
        api.command(TELLER, "transfer-internal", key, transferPayload("001400000001", "009999999999", "1.00"))
                .expectError(404, "ACCOUNT_NOT_FOUND");
    }

    @Test
    void aRepeatedRequestIsMarkedAsReplay() {
        String first = api.command(TELLER, "transfer-internal", key, TRANSFER).expect(200).text("/reference");
        Api.Answer second = api.command(TELLER, "transfer-internal", key, TRANSFER).expect(200);
        assertThat(second.body().required("replayed").booleanValue()).isTrue();
        assertThat(second.text("/reference")).isEqualTo(first);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "{", "[]", "\"text\"", "{\"amount\":\"1.00\",\"amount\":\"2.00\"}", "{} {}",
        "{\"narrative\":\"x\\ud83cy\"}", "{\"narrative\":\"x\\udf3ey\"}", "{\"narrative\\ud83c\":\"x\"}"})
    void aBrokenBodyIsAValidationErrorAndNeverAServerError(String body) {
        Api.Answer refused = api.command(TELLER, "transfer-internal", key, body).expectError(400, "VALIDATION_FAILED");
        assertThat(refused.body().at("/error/field").isNull()).as("no field of an unreadable body").isTrue();
    }

    @Test
    void theOrderOfChecksIsPermissionThenKeyThenPayload() {
        api.command("AUDITOR01", "transfer-internal", request -> request.content("{")).expectError(403, "FORBIDDEN");
        api.command(TELLER, "transfer-internal", request -> request.content("{")).expectError(400, "IDEMPOTENCY_KEY_REQUIRED");
        api.command(TELLER, "transfer-internal", key, "x".repeat(300_000)).expectError(400, "VALIDATION_FAILED");
        api.command(TELLER, "transfer-internal", request -> request.header("Idempotency-Key", key).header("X-Nexus-Channel", "FAX")
                .content("{}")).expectError(400, "VALIDATION_FAILED");
    }

    @ParameterizedTest
    @ValueSource(strings = {"short", "with blank", "<script>alert(1)</script>"})
    void aMalformedKeyIsNeitherAnsweredNorKept(String malformed) {
        Api.Answer refused = api.command(TELLER, "transfer-internal", malformed, TRANSFER).expectError(400, "IDEMPOTENCY_KEY_REQUIRED");
        assertThat(refused.text("/error/field")).isEqualTo("requestKey");
        assertThat(refused.body().required("requestKey").isNull()).isTrue();
        assertThat(api.get("AUDITOR01", "/api/v1/audit", request -> request.param("size", "1")).expect(200).body()
                .at("/items/0/requestKey").isNull()).isTrue();
    }

    @Test
    void aStoredResultIsShownToItsOwnerOnly() {
        String reference = api.command(TELLER, "transfer-internal", key, TRANSFER).expect(200).text("/reference");
        Api.Answer stored = api.get(TELLER, "/api/v1/requests/{requestKey}", key).expect(200);
        assertThat(stored.text("/reference")).isEqualTo(reference);
        assertThat(stored.body().required("replayed").booleanValue()).isTrue();
        api.get("TELLER02", "/api/v1/requests/{requestKey}", key).expectError(404, "NOT_FOUND");
        api.get(TELLER, "/api/v1/requests/{requestKey}", "never-used-key").expectError(404, "NOT_FOUND");
    }

    @Test
    void theCorrelationIdLinksResponseJournalAndLogWithoutPayload(CapturedOutput output) {
        Api.Answer posted = api.command(TELLER, "transfer-internal", request -> request.header("Idempotency-Key", key)
                .header("X-Correlation-Id", "trace-4711").content("""
                        {"fromAccountNo":"001400000001","toAccountNo":"001400000002","amount":"123456.00","narrative":"Private note"}"""))
                .expect(200);
        assertThat(posted.response().getHeader("X-Correlation-Id")).isEqualTo("trace-4711");
        assertThat(posted.text("/correlationId")).isEqualTo("trace-4711");
        Api.Answer journal = api.get(TELLER, "/api/v1/journals/{reference}", posted.text("/reference")).expect(200);
        assertThat(journal.text("/correlationId")).isEqualTo("trace-4711");
        assertThat(output).contains("Command TRANSFER_INTERNAL ended as POSTED")
                .doesNotContain("Private note", "123456", "001400000001", api.token(TELLER));
    }

    @Test
    void anUnusableCorrelationIdIsReplaced() {
        Api.Answer answer = api.get(TELLER, "/api/v1/auth/me", request -> request.header("X-Correlation-Id", "bad id\u0001"));
        assertThat(answer.response().getHeader("X-Correlation-Id")).matches("[0-9a-f-]{36}");
    }

    @Test
    void everyAnswerNamesTheModeThatProducedIt() {
        List<Api.Answer> answers = List.of(
                api.command(TELLER, "transfer-internal", key, TRANSFER).expect(200),
                api.get(TELLER, "/api/v1/accounts/{accountNo}", "001400000001").expect(200),
                api.get(TELLER, "/api/v1/requests/{requestKey}", "never-used-key").expect(404),
                api.call("GET", "/api/v1/auth/me", request -> request).expect(401));
        assertThat(answers).allSatisfy(answer ->
                assertThat(answer.response().getHeader("X-Nexus-Execution-Mode")).isEqualTo("REFERENCE"));
    }
}
