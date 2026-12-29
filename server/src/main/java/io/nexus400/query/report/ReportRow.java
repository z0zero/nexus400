package io.nexus400.query.report;

import java.math.BigDecimal;

/** @param amount positive on the normal side of the GL class */
public record ReportRow(String gl, String name, BigDecimal amount) {
}
