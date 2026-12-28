package io.nexus400.core.command;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** SHA-256 digests over canonical command content. */
public final class Fingerprint {

    private Fingerprint() {
    }

    /** Identifies a command for idempotency: same operation, user, channel and canonical payload. */
    public static String of(Operation operation, UserContext user, Channel channel, ObjectNode canonicalPayload) {
        return sha256(String.join("\n", operation.name(), user.userId(), channel.code(), canonicalPayload.toString()));
    }

    /** Identifies the content that was sent, whatever became of it. */
    public static String ofPayload(JsonNode payload) {
        return sha256(SortedJson.text(payload));
    }

    public static String sha256(String text) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("Every Java platform provides SHA-256", impossible);
        }
    }
}
