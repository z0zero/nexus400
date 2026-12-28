package io.nexus400.query.report;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.GlAccount.GlClass;
import io.nexus400.core.money.Money;
import java.math.BigDecimal;
import java.util.Comparator;
import java.util.List;
import java.util.function.BiFunction;
import java.util.stream.Collectors;

/** GL balances of one currency, ready to be laid out as a statement. */
record GlBalances(Catalog catalog, List<Balance> balances) {

    /** @param net debit minus credit */
    record Balance(String gl, String currency, BigDecimal net) {
    }

    /** Builds one section per currency, the base currency first. A currency is never translated into another. */
    static <T> List<T> perCurrency(Catalog catalog, List<Balance> balances, BiFunction<String, GlBalances, T> section) {
        String base = catalog.baseCurrency().code();
        return balances.stream().collect(Collectors.groupingBy(Balance::currency)).entrySet().stream()
                .sorted(Comparator.comparing(currency -> currency.getKey().equals(base) ? "" : currency.getKey()))
                .map(currency -> section.apply(currency.getKey(), new GlBalances(catalog, currency.getValue())))
                .toList();
    }

    /** The accounts of the class that have a balance, ascending by code. */
    List<ReportRow> rows(GlClass glClass) {
        boolean debit = glClass == GlClass.ASSET || glClass == GlClass.EXPENSE;
        return balances.stream()
                .filter(balance -> balance.net().signum() != 0 && catalog.glAccount(balance.gl()).glClass() == glClass)
                .sorted(Comparator.comparing(Balance::gl))
                .map(balance -> new ReportRow(balance.gl(), catalog.glAccount(balance.gl()).name(),
                        debit ? balance.net() : balance.net().negate()))
                .toList();
    }

    static BigDecimal total(List<ReportRow> rows) {
        return rows.stream().map(ReportRow::amount).reduce(Money.ZERO, BigDecimal::add);
    }
}
