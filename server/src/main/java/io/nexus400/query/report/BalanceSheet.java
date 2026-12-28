package io.nexus400.query.report;

import io.nexus400.core.catalog.GlAccount.GlClass;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/** @param branch null for the whole bank */
public record BalanceSheet(LocalDate businessDate, String branch, List<Section> sections) {

    /**
     * @param currentResult income minus expense that no year-end close has moved to equity yet
     * @param totalEquity with the current result
     * @param difference assets minus liabilities and equity
     */
    public record Section(String currency, List<ReportRow> assets, List<ReportRow> liabilities, List<ReportRow> equity,
            BigDecimal currentResult, BigDecimal totalAssets, BigDecimal totalLiabilities, BigDecimal totalEquity, BigDecimal difference) {

        static Section of(String currency, GlBalances balances) {
            List<ReportRow> assets = balances.rows(GlClass.ASSET);
            List<ReportRow> liabilities = balances.rows(GlClass.LIABILITY);
            List<ReportRow> equity = balances.rows(GlClass.EQUITY);
            BigDecimal currentResult = GlBalances.total(balances.rows(GlClass.INCOME))
                    .subtract(GlBalances.total(balances.rows(GlClass.EXPENSE)));
            BigDecimal totalAssets = GlBalances.total(assets);
            BigDecimal totalLiabilities = GlBalances.total(liabilities);
            BigDecimal totalEquity = GlBalances.total(equity).add(currentResult);
            return new Section(currency, assets, liabilities, equity, currentResult, totalAssets, totalLiabilities, totalEquity,
                    totalAssets.subtract(totalLiabilities).subtract(totalEquity));
        }
    }
}
