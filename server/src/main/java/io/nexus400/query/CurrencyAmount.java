package io.nexus400.query;

import java.math.BigDecimal;

public record CurrencyAmount(String currency, BigDecimal amount) {
}
