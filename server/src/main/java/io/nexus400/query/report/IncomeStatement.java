package io.nexus400.query.report;

import io.nexus400.core.catalog.GlAccount.GlClass;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/** @param branch null for the whole bank */
public record IncomeStatement(LocalDate from, LocalDate to, String branch, List<Section> sections) {

    public record Section(String currency, List<ReportRow> income, List<ReportRow> expense, BigDecimal totalIncome,
            BigDecimal totalExpense, BigDecimal netResult) {

        static Section of(String currency, GlBalances balances) {
            List<ReportRow> income = balances.rows(GlClass.INCOME);
            List<ReportRow> expense = balances.rows(GlClass.EXPENSE);
            BigDecimal totalIncome = GlBalances.total(income);
            BigDecimal totalExpense = GlBalances.total(expense);
            return new Section(currency, income, expense, totalIncome, totalExpense, totalIncome.subtract(totalExpense));
        }
    }
}
