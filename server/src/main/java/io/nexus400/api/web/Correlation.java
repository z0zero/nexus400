package io.nexus400.api.web;

import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.MDC;

/** The identifier that ties a request to its log lines, audit record and journal. */
public final class Correlation {

    public static final String HEADER = "X-Correlation-Id";

    private static final String MDC_KEY = "correlationId";
    private static final Pattern ACCEPTED = Pattern.compile("[A-Za-z0-9._:-]{1,64}");

    private Correlation() {
    }

    /** The identifier of the current request. */
    public static String id() {
        return MDC.get(MDC_KEY);
    }

    /** Gives the current thread the supplied identifier if it is well formed, and a new one otherwise. */
    public static String begin(String supplied) {
        String id = supplied != null && ACCEPTED.matcher(supplied).matches() ? supplied : UUID.randomUUID().toString();
        MDC.put(MDC_KEY, id);
        return id;
    }

    public static void end() {
        MDC.remove(MDC_KEY);
    }
}
