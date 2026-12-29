package io.nexus400.query;

import java.math.BigDecimal;
import java.util.Comparator;
import java.util.List;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;

public record CurrencyAmount(String currency, BigDecimal amount) {

    /** Adds the amounts up to one entry per currency. */
    public static List<CurrencyAmount> totals(Stream<CurrencyAmount> amounts, Comparator<String> currencyOrder) {
        return amounts.collect(Collectors.toMap(CurrencyAmount::currency, Function.identity(), CurrencyAmount::plus,
                () -> new TreeMap<>(currencyOrder))).values().stream().toList();
    }

    private CurrencyAmount plus(CurrencyAmount other) {
        return new CurrencyAmount(currency, amount.add(other.amount));
    }
}
