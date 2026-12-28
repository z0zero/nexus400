package io.nexus400.query.gl;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.nexus400.core.catalog.GlAccount.GlClass;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

/**
 * Movements of one GL account in one currency. Opening, closing and totals cover the whole range, the items one page of it.
 * Balances are debit minus credit.
 *
 * @param branch null for the whole bank
 */
public record GlLedger(String gl, String name, @JsonProperty("class") GlClass glClass, String branch, String currency, LocalDate from,
        LocalDate to, BigDecimal opening, BigDecimal closing, Totals totals, List<Line> items, int page, int size, long total) {

    public record Totals(BigDecimal debitAmount, BigDecimal creditAmount, long debitCount, long creditCount) {
    }

    /** @param balance balance of the GL account after this line */
    public record Line(String reference, int lineNo, String txnCode, LocalDate businessDate, LocalDateTime postedAt, String branch,
            String accountNo, String narrative, String drCr, BigDecimal amount, BigDecimal balance) {
    }
}
