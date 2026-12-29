package io.nexus400.core.command;

import java.util.regex.Pattern;

/** The form of request keys. */
public final class RequestKey {

    private static final Pattern FORM = Pattern.compile("[A-Za-z0-9._:-]{8,64}");

    private RequestKey() {
    }

    /** The key, or null when it is missing or malformed. Answers and audit records never repeat a malformed one. */
    public static String wellFormed(String key) {
        return key != null && FORM.matcher(key).matches() ? key : null;
    }
}
