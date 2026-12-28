package io.nexus400.query;

/** Shapes of the codes a caller may search by, as the contract defines them. Another shape is a mistake, not an empty result. */
public final class CodePatterns {

    public static final String BRANCH = "[0-9]{3}";
    public static final String ACCOUNT = "[0-9]{12}";
    public static final String PRODUCT = "[A-Z0-9-]{1,10}";
    public static final String USER = "[A-Z0-9]{1,10}";
    public static final String JOURNAL = "NX[1-9][0-9]*";
    public static final String TXN_CODE = "[A-Z]{3}";
    public static final String CHANNEL = "[A-Z0-9]{1,10}";

    /** Free search text without control characters, some of which no database column can hold. */
    public static final String TEXT = "\\P{Cntrl}*";
    public static final int MAX_TEXT = 80;

    private CodePatterns() {
    }
}
