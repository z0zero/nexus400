package io.nexus400.reference.fx;

import java.math.BigDecimal;
import java.time.LocalDate;

/** What one unit of a foreign currency costs in rupiah on a date. */
public record FxRate(String currency, LocalDate rateDate, BigDecimal buy, BigDecimal mid, BigDecimal sell) {
}
