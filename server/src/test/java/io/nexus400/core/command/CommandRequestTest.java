package io.nexus400.core.command;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class CommandRequestTest {

    private final JsonMapper mapper = new JsonMapper();

    private static CommandRequest with(JsonNode payload) {
        return new CommandRequest(Operation.TRANSFER_INTERNAL, Channel.TELLER, null, "surrogate-1", payload, "c-1");
    }

    /** Written as UTF-8 a half becomes a question mark, so the engine would store and compare another text than it was sent. */
    @ParameterizedTest
    @ValueSource(strings = {
        "{\"narrative\":\"x\\ud83cy\"}",
        "{\"narrative\":\"x\\udf3ey\"}",
        "{\"narrative\":\"\\udf3e\\ud83c\"}",
        "{\"narrative\":\"\\ud83c\"}",
        "{\"lines\":[{\"gl\":\"5900\"},{\"gl\":\"\\udf3e\"}]}"
    })
    void aPayloadWithHalfOfASurrogatePairIsUnreadable(String payload) {
        assertThat(with(mapper.readTree(payload)).payload()).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"{\"narrative\":\"\\ud83c\\udf3e \ud83c\udf3e \\ufffd ?\"}", "{\"narrative\":\"\\\\ud83c\"}", "[]", "null"})
    void anyOtherPayloadArrivesUnchanged(String payload) {
        JsonNode document = mapper.readTree(payload);
        assertThat(with(document).payload()).isSameAs(document);
    }
}
