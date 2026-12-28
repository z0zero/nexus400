package io.nexus400.api.web;

import java.util.regex.Pattern;
import org.slf4j.MDC;

/** The identifier that ties a request to its log lines, audit record and journal. */
public final class Correlation {

    static final String HEADER = "X-Correlation-Id";
    static final String MDC_KEY = "correlationId";
    static final Pattern ACCEPTED = Pattern.compile("[A-Za-z0-9._:-]{1,64}");

    private Correlation() {
    }

    /** The identifier of the current request. */
    public static String id() {
        return MDC.get(MDC_KEY);
    }
}
