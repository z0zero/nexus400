package io.nexus400.query.gl;

import io.nexus400.core.catalog.BatchKind;
import java.math.BigDecimal;
import java.time.LocalDate;

/** @param closingBalance debit minus credit */
public record GlSnapshot(LocalDate businessDate, BatchKind kind, String branch, String gl, String currency, BigDecimal closingBalance) {

    static final String COLUMNS = "business_date, batch_kind as kind, branch_code as branch, gl_code as gl, currency, closing_balance";
}
