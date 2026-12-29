package io.nexus400.query.report;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.GlAccount.GlClass;
import io.nexus400.core.money.Money;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.BiFunction;

/** GL balances of one currency, ready to be laid out as a statement. */
record GlBalances(Catalog catalog, List<Balance> balances) {

    /** @param net debit minus credit */
    record Balance(String gl, String currency, BigDecimal net) {
    }

    /**
     * Builds one section per currency. A currency is never translated into another.
     *
     * @param classes what the statement lists; a currency without a row in any of them has no section
     */
    static <T> List<T> perCurrency(Catalog catalog, List<Balance> balances, Set<GlClass> classes,
            BiFunction<String, GlBalances, T> section) {
        Map<String, List<Balance>> perCurrency = new TreeMap<>(catalog.currencyOrder());
        balances.forEach(balance -> perCurrency.computeIfAbsent(balance.currency(), currency -> new ArrayList<>()).add(balance));
        return perCurrency.entrySet().stream()
                .map(entry -> Map.entry(entry.getKey(), new GlBalances(catalog, entry.getValue())))
                .filter(entry -> classes.stream().anyMatch(glClass -> !entry.getValue().rows(glClass).isEmpty()))
                .map(entry -> section.apply(entry.getKey(), entry.getValue()))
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
