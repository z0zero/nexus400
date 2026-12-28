package io.nexus400.reference.closing;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/**
 * The text under a seal: the previous digest, then every record on a line of its own. It is digested while it is read, because a
 * day may hold many records.
 */
final class SealedText {

    private final MessageDigest text;
    private int count;
    private Long first;
    private Long last;

    /** @param previousDigest null for the first seal */
    SealedText(String previousDigest) {
        try {
            text = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("Every Java platform provides SHA-256", impossible);
        }
        append(previousDigest == null ? "" : previousDigest);
    }

    void add(long auditNo, String record) {
        append("\n" + record);
        count++;
        first = first == null ? auditNo : first;
        last = auditNo;
    }

    private void append(String part) {
        text.update(part.getBytes(StandardCharsets.UTF_8));
    }

    int count() {
        return count;
    }

    /** Null when nothing was sealed; {@link #last()} likewise. */
    Long first() {
        return first;
    }

    Long last() {
        return last;
    }

    /** Ends the text. A seal without records still covers the line feed after the previous digest. */
    String digest() {
        if (count == 0) {
            append("\n");
        }
        return HexFormat.of().formatHex(text.digest());
    }
}
