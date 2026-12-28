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

    private String digest(String payload) {
        return Fingerprint.ofPayload(mapper.readTree(payload));
    }
}
