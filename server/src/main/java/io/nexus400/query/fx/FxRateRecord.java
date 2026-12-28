package io.nexus400.query.fx;

import java.math.BigDecimal;
import java.time.LocalDate;

/** Rupiah per unit of the currency, as the bank buys and sells it. */
public record FxRateRecord(String currency, LocalDate rateDate, BigDecimal buy, BigDecimal mid, BigDecimal sell) {

    static final String COLUMNS = "currency, rate_date, buy_rate as buy, mid_rate as mid, sell_rate as sell";
}
