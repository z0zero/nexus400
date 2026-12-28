package io.nexus400.core.error;

import java.util.Locale;

/** One entry of the error catalogue. */
public record ErrorDefinition(String code, String symbol, int http, String en, String id) {

    public String message(Locale locale) {
        return "id".equals(locale.getLanguage()) ? id : en;
    }

    /** Technical failures are reported as FAILED, business refusals as REJECTED. */
    public boolean technical() {
        return http >= 500;
    }
}
