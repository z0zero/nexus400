package io.nexus400.rules;

/**
 * Text on a journal that names the other side of a payment. The journal keeps it nowhere else, and its text is limited, so put
 * first what must survive: the end is cut when the parts are longer together.
 */
public final class Narrative {

    /** Characters as the contract counts them, which is also how the database does. */
    static final int MAX_CODE_POINTS = 140;

    private Narrative() {
    }

    public static String of(String... parts) {
        String text = String.join(", ", parts);
        return text.codePointCount(0, text.length()) <= MAX_CODE_POINTS ? text
                : text.substring(0, text.offsetByCodePoints(0, MAX_CODE_POINTS));
    }
}
