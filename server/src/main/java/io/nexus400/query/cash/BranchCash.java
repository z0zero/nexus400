package io.nexus400.query.cash;

import io.nexus400.query.CurrencyAmount;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/** Physical cash of the bank at the end of a business date, or up to now for the current one. */
public record BranchCash(LocalDate businessDate, List<Row> rows, List<CurrencyAmount> totals) {

    public record Row(String branch, String branchName, String currency, BigDecimal vault, BigDecimal tellers, BigDecimal total,
            int openTills) {
    }
}
