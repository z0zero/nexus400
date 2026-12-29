package io.nexus400.core.command;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.nexus400.core.catalog.CatalogLoader;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import java.util.Collections;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

class PayloadValidatorTest {

    private final PayloadValidator validator = new PayloadValidator(CatalogLoader.load());
    private final JsonMapper mapper = new JsonMapper();

    private JsonNode json(String text) {
        return mapper.readTree(text.replace('\'', '"'));
    }

    @Test
    void theCanonicalFormDoesNotDependOnOrderNotationOrNulls() {
        JsonNode one = json("{'fromAccountNo':'001400000001','toAccountNo':'001400000002','amount':'100000.00'}");
        JsonNode other = json("{'narrative':null,'amount':'100000','toAccountNo':'001400000002','fromAccountNo':'001400000001'}");
        assertThat(validator.canonical(Operation.TRANSFER_INTERNAL, one))
                .hasToString("{\"amount\":\"100000.00\",\"fromAccountNo\":\"001400000001\",\"toAccountNo\":\"001400000002\"}")
                .hasToString(validator.canonical(Operation.TRANSFER_INTERNAL, other).toString());
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            TRANSFER_INTERNAL | {'fromAccountNo':'1','amount':'0.00'}                                | VALIDATION_FAILED | toAccountNo
            TRANSFER_INTERNAL | {'fromAccountNo':'1','toAccountNo':'2','amount':'0.00'}              | AMOUNT_INVALID    | amount
            TRANSFER_INTERNAL | {'fromAccountNo':'1','toAccountNo':'2','amount':'1000000000000.00'}  | AMOUNT_INVALID    | amount
            TRANSFER_INTERNAL | {'fromAccountNo':'1','toAccountNo':'2','amount':1000}                | AMOUNT_INVALID    | amount
            TRANSFER_INTERNAL | {'fromAccountNo':'1','toAccountNo':'2','amount':'1','note':'x'}      | VALIDATION_FAILED | note
            TRANSFER_INTERNAL | {'amount':'0','a-b':'x'}                                             | VALIDATION_FAILED |
            TRANSFER_INTERNAL | {'fromAccountNo':['1'],'toAccountNo':'2','amount':'1'}               | VALIDATION_FAILED | fromAccountNo
            TRANSFER_INTERNAL | {'fromAccountNo':'1','toAccountNo':'2','amount':' '}                 | VALIDATION_FAILED | amount
            TRANSFER_INTERNAL | {'fromAccountNo':'1','toAccountNo':'2','amount':null}                | VALIDATION_FAILED | amount
            TRANSFER_INTERNAL | {'fromAccountNo':'1','toAccountNo':'2','amount':'1e3'}               | AMOUNT_INVALID    | amount
            PAYROLL_BATCH     | {'fromAccountNo':'1','batchName':'x','lines':[]}                     | VALIDATION_FAILED | lines
            PAYROLL_BATCH     | {'fromAccountNo':'1','batchName':'x','lines':[{'amount':'1','bank':'x'}]} | VALIDATION_FAILED | lines[0].bank
            PAYROLL_BATCH     | {'fromAccountNo':'1','batchName':'x','lines':[{'amount':'1','a b':'x'}]}  | VALIDATION_FAILED |
            GL_JOURNAL        | {'narrative':'x','lines':[{'branch':'000'}]}                       | VALIDATION_FAILED | lines
            BATCH_RUN         | {'kind':'EOW','businessDate':'2026-01-30'}                           | VALIDATION_FAILED | kind
            BATCH_RUN         | {'kind':'EOD','businessDate':'2026-02-30'}                           | VALIDATION_FAILED | businessDate
            """)
    void problemsNameTheField(Operation operation, String payload, ErrorCode code, String field) {
        assertThatThrownBy(() -> validator.canonical(operation, json(payload)))
                .isInstanceOfSatisfying(NxException.class, refusal -> {
                    assertThat(refusal.code()).isEqualTo(code);
                    assertThat(refusal.field()).isEqualTo(field);
                });
    }

    @ParameterizedTest
    @CsvSource({"40, true", "41, false"})
    void onlyAShortUnknownNameIsRepeated(int length, boolean named) {
        String name = "x".repeat(length);
        assertThatThrownBy(() -> validator.canonical(Operation.TILL_CLOSE, json("{'countedAmount':'0','" + name + "':'1'}")))
                .isInstanceOfSatisfying(NxException.class, refusal -> assertThat(refusal.field()).isEqualTo(named ? name : null));
    }

    @Test
    void anUnknownFieldWithoutAValueIsNotThere() {
        assertThat(validator.canonical(Operation.TILL_CLOSE, json("{'countedAmount':'1','note':null,'remark':' '}")))
                .hasToString("{\"countedAmount\":\"1.00\"}");
    }

    @Test
    void surplusDigitsAreKeptAndLeadingZerosAreNot() {
        String payload = "{'fromAccountNo':'1','toAccountNo':'2','amount':'%s'}";
        assertThat(validator.canonical(Operation.TRANSFER_INTERNAL, json(payload.formatted("10.005"))).get("amount").stringValue())
                .isEqualTo("10.005");
        assertThat(validator.canonical(Operation.TRANSFER_INTERNAL, json(payload.formatted("0".repeat(30) + "10.0")))
                .get("amount").stringValue()).isEqualTo("10.00");
    }

    @ParameterizedTest
    @CsvSource({"' Sewa\t', Sewa", "'\r\n Sewa  Januari ', Sewa  Januari", "'\u00a0Sewa\u2003', '\u00a0Sewa\u2003'",
            "'Se\u00a0wa', 'Se\u00a0wa'"})
    void onlyFourCharactersAreTrimmed(String narrative, String expected) {
        assertThat(narrated(narrative).get("narrative").stringValue()).isEqualTo(expected);
    }

    @ParameterizedTest
    @ValueSource(strings = {"Se\twa", "Se\nwa", "\u0000Sewa", "Sewa\u001f", "Se\u007fwa", "Se\u0085wa", "Se\u009fwa", "\u000bSewa"})
    void controlCharactersInsideTextAreRefused(String narrative) {
        assertThatThrownBy(() -> narrated(narrative)).isInstanceOfSatisfying(NxException.class, refusal -> {
            assertThat(refusal.code()).isEqualTo(ErrorCode.VALIDATION_FAILED);
            assertThat(refusal.field()).isEqualTo("narrative");
        });
    }

    @Test
    void textIsMeasuredInCharactersAfterTrimming() {
        String longest = "\ud83c\udfe6".repeat(PayloadValidator.MAX_TEXT);
        assertThat(narrated(" " + longest + " ").get("narrative").stringValue()).isEqualTo(longest);
        assertThatThrownBy(() -> narrated(longest + "x")).isInstanceOf(NxException.class);
    }

    @ParameterizedTest
    @CsvSource({"1, false", "2, true", "500, true", "501, false"})
    void aManualJournalHasTwoToFiveHundredLines(int lines, boolean accepted) {
        String line = "{'branch':'000','gl':'4010','currency':'IDR','drCr':'D','amount':'1'}";
        JsonNode payload = json("{'narrative':'x','lines':[" + String.join(",", Collections.nCopies(lines, line)) + "]}");
        if (accepted) {
            assertThat(validator.canonical(Operation.GL_JOURNAL, payload).get("lines")).hasSize(lines);
        } else {
            assertThatThrownBy(() -> validator.canonical(Operation.GL_JOURNAL, payload))
                    .isInstanceOfSatisfying(NxException.class, refusal -> assertThat(refusal.field()).isEqualTo("lines"));
        }
    }

    private ObjectNode narrated(String narrative) {
        return validator.canonical(Operation.TRANSFER_INTERNAL, mapper.valueToTree(
                Map.of("fromAccountNo", "1", "toAccountNo", "2", "amount", "1", "narrative", narrative)));
    }

    @Test
    void anEmptyDrawerIsAValidCount() {
        assertThat(validator.canonical(Operation.TILL_CLOSE, json("{'countedAmount':'0'}")))
                .hasToString("{\"countedAmount\":\"0.00\"}");
    }
}
