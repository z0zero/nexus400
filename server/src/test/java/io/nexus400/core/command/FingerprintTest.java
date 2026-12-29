package io.nexus400.core.command;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class FingerprintTest {

    private final JsonMapper mapper = new JsonMapper();

    @Test
    void thePayloadDigestIgnoresKeyOrderAndNullsOnly() {
        String digest = digest("{\"b\":{\"y\":1,\"x\":null},\"a\":\"1\"}");
        assertThat(digest).isEqualTo(Fingerprint.sha256("{\"a\":\"1\",\"b\":{\"y\":1}}"))
                .isEqualTo(digest("{ \"a\": \"1\", \"b\": { \"y\": 1 }, \"c\": null }"))
                .isNotEqualTo(digest("{\"a\":\"1.0\",\"b\":{\"y\":1}}"))
                .isNotEqualTo(digest("{\"a\":\"1\",\"b\":{\"y\":1},\"c\":\"\"}"));
    }

    /** UTF-16, in which Java compares text, puts U+1F33E before U+FFFD. The contract orders by code points. */
    @Test
    void keysAreSortedByTheirCodePoints() {
        assertThat(digest("{\"\ud83c\udf3e\":1,\"\ufffd\":2,\"a\":3,\"_\":4,\"Z\":5,\"aa\":6}"))
                .isEqualTo(Fingerprint.sha256("{\"Z\":5,\"_\":4,\"a\":3,\"aa\":6,\"\ufffd\":2,\"\ud83c\udf3e\":1}"));
    }

    private String digest(String payload) {
        return Fingerprint.ofPayload(mapper.readTree(payload));
    }
}
