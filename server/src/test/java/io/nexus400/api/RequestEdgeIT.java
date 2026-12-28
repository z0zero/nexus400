package io.nexus400.api;

import static io.nexus400.support.Bank.TELLER;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.util.function.UnaryOperator;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** What a client can get wrong before any command or query is judged. */
@SandboxTest
class RequestEdgeIT {

    private static final String ADMIN = "ADMIN01";
    private static final String LOGIN = "/api/v1/auth/login";
    private static final String RESET = "/api/v1/sandbox/reset";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private static UnaryOperator<MockHttpServletRequestBuilder> json(String body) {
        return request -> request.contentType(MediaType.APPLICATION_JSON).content(body);
    }

    /** A refusal after the posting would tell the teller that no money moved. */
    @ParameterizedTest
    @ValueSource(strings = {"*/*", "text/html", "application/xml", "text/csv", "garbage"})
    void aPostedCommandIsAnsweredAsJsonWhateverTheClientAccepts(String accept) {
        Api.Answer posted = api.command(TELLER, "transfer-internal", request -> request.header("Idempotency-Key", Bank.newKey())
                .header(HttpHeaders.ACCEPT, accept).content("""
                        {"fromAccountNo":"001400000001","toAccountNo":"001400000002","amount":"1.00"}""")).expect(200);
        assertThat(posted.text("/status")).isEqualTo("POSTED");
        assertThat(posted.response().getContentType()).startsWith(MediaType.APPLICATION_JSON_VALUE);
    }

    @Test
    void anOversizedSignInIsRefusedUnread() {
        String filler = " ".repeat(5_000);
        api.call("POST", LOGIN, json("{\"userId\":\"TELLER01\"," + filler + "\"password\":\"" + Api.PASSWORD + "\"}"))
                .expectError(400, "VALIDATION_FAILED");
        api.post(ADMIN, RESET, request -> request.content("{" + filler + "\"seed\":\"core\"}")).expectError(400, "VALIDATION_FAILED");
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "{\"userId\":\"TELLER01\",\"password\":\"nexus400-sandbox\",\"role\":\"ADMIN\"}",
        "{\"userId\":\"TELLER01\",\"userId\":\"ADMIN01\",\"password\":\"nexus400-sandbox\"}",
        "{\"userId\":\"TELLER01\",\"password\":\"nexus400-sandbox\"} {}",
        "{\"userId\":\"TELLER01\",\"password\":12345678}",
        "{\"userId\":\"TELL\\u0000R1\",\"password\":\"nexus400-sandbox\"}"
    })
    void aSignInOutsideTheSchemaIsRefused(String body) {
        api.call("POST", LOGIN, json(body)).expectError(400, "VALIDATION_FAILED");
    }

    @Test
    void anExpiredSessionDoesNotStandInTheWayOfTheNextSignIn() {
        api.call("POST", LOGIN, request -> json("{\"userId\":\"TELLER01\",\"password\":\"" + Api.PASSWORD + "\"}").apply(request)
                .header(HttpHeaders.AUTHORIZATION, "Bearer expired")).expect(200);
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            {}                            | 2026-01-30
            {"businessDate":null}         | 2026-01-30
            {"businessDate":"2026-02-02"} | 2026-02-02
            {"businessDate":"2026-01-02"} | 2026-01-02""")
    void aResetOpensTheSeededOrTheRequestedDay(String overrides, String opened) {
        Api.Answer reset = api.post(ADMIN, RESET, request -> request.content("{\"seed\":\"core\",\"seedOverrides\":" + overrides + "}"))
                .expect(200);
        assertThat(reset.text("/businessDate")).isEqualTo(opened);
    }

    /** A holiday before the seeded deposit starts, the business day before it, a Saturday and a holiday after it. */
    @ParameterizedTest
    @ValueSource(strings = {"2026-01-01", "2025-12-31", "2026-02-28", "2026-02-17"})
    void aDayThatCannotBeOpenedChangesNothing(String day) {
        bank.transfer("001400000001", "001400000002", "500000.00");
        Api.Answer refused = api.post(ADMIN, RESET,
                request -> request.content("{\"seed\":\"core\",\"seedOverrides\":{\"businessDate\":\"" + day + "\"}}"))
                .expectError(400, "VALIDATION_FAILED");
        assertThat(refused.text("/error/field")).isEqualTo("seedOverrides.businessDate");
        assertThat(bank.ledger("001400000001")).isEqualTo("12000000.00");
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "{\"seed\":\"core\",\"seedOverrides\":{\"businessDate\":20480}}",
        "{\"seed\":\"core\",\"seedOverrides\":{\"businessDate\":[2026,2,2]}}",
        "{\"seed\":\"core\",\"seedOverrides\":{\"businessDate\":\"+12026-02-02\"}}",
        "{\"seed\":\"core\",\"seedOverrides\":{\"closeSeedTill\":true}}"
    })
    void aResetOutsideTheSchemaChangesNothing(String body) {
        bank.transfer("001400000001", "001400000002", "500000.00");
        api.post(ADMIN, RESET, request -> request.content(body)).expectError(400, "VALIDATION_FAILED");
        assertThat(bank.ledger("001400000001")).isEqualTo("12000000.00");
    }

    @ParameterizedTest
    @ValueSource(strings = {"{\"point\":0,\"remaining\":1}", "{\"point\":\"AFTER_DEBIT\",\"remaining\":\"1\"}",
        "{\"point\":\"AFTER_DEBIT\",\"remaining\":1.9}", "{\"point\":\"AFTER_DEBIT\",\"remaining\":true}"})
    void aFaultOutsideTheSchemaIsRefused(String body) {
        api.post(ADMIN, "/api/v1/sandbox/faults", request -> request.content(body)).expectError(400, "VALIDATION_FAILED");
    }

    @Test
    void permissionIsJudgedBeforeTheBodyOfASandboxRequest() {
        api.post(TELLER, RESET, request -> request.content("{")).expectError(403, "FORBIDDEN");
    }

    @ParameterizedTest
    @ValueSource(strings = {"+999999999-12-31", "-0001-01-01", "0000-01-01", "2026-02-30", "2026-1-5", "20260105"})
    void aDateOutsideTheFormatIsRefused(String date) {
        api.get("AUDITOR01", "/api/v1/accounts/{accountNo}/statement", request -> request.param("to", date), "001400000001")
                .expectError(400, "VALIDATION_FAILED");
    }

    @ParameterizedTest
    @ValueSource(strings = {"channel=FAX", "txnCode=ZZZ"})
    void anUnknownCodeInTheJournalSearchIsAMistake(String filter) {
        String[] parts = filter.split("=");
        api.get("AUDITOR01", "/api/v1/journals", request -> request.param(parts[0], parts[1])).expectError(400, "VALIDATION_FAILED");
    }
}
