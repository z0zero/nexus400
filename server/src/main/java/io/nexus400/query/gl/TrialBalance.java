package io.nexus400.query.gl;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.nexus400.core.catalog.GlAccount.GlClass;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/**
 * Every GL position that ever moved, with the movement of one business date.
 *
 * @param branch null when the rows add up all branches
 * @param balanced true when no currency has a difference
 */
public record TrialBalance(LocalDate businessDate, String branch, boolean balanced, List<Row> rows, List<Total> totals) {

    /**
     * @param opening balance before the date, debit minus credit
     * @param closingDebit the closing balance when it is a debit, otherwise zero
     */
    public record Row(String gl, String name, @JsonProperty("class") GlClass glClass, String currency, BigDecimal opening,
            BigDecimal debitTotal, BigDecimal creditTotal, BigDecimal closingDebit, BigDecimal closingCredit) {
    }

    /** @param difference closing debits minus closing credits */
    public record Total(String currency, BigDecimal debitTotal, BigDecimal creditTotal, BigDecimal closingDebit, BigDecimal closingCredit,
            BigDecimal difference) {
    }
}
