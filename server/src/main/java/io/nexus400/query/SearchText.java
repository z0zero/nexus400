package io.nexus400.query;

import java.util.Locale;

/** Free search text in the form the conditions compare with: lower case, no surrounding blanks, null when nothing is left. */
public final class SearchText {

    private SearchText() {
    }

    public static String of(String entered) {
        return entered == null || entered.isBlank() ? null : entered.strip().toLowerCase(Locale.ROOT);
    }
}
