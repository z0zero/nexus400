package io.nexus400.reference.fx;

import java.time.LocalDate;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Daily rates. They are read without a lock, so a deal uses the rate that was committed when it started. */
@Repository
public class FxRateStore {

    private final JdbcClient jdbc;

    FxRateStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** The latest rate dated on or before the date, however old it is. */
    public Optional<FxRate> latest(String currency, LocalDate onOrBefore) {
        return jdbc.sql("""
                        select currency, rate_date, buy_rate as buy, mid_rate as mid, sell_rate as sell
                        from fx_rate
                        where currency = ? and rate_date <= ?
                        order by rate_date desc
                        limit 1
                        """)
                .params(currency, onOrBefore)
                .query(FxRate.class)
                .optional();
    }

    /** Replaces the rate of the same currency and date. */
    public void save(FxRate rate) {
        jdbc.sql("""
                        insert into fx_rate (currency, rate_date, buy_rate, mid_rate, sell_rate) values (?, ?, ?, ?, ?)
                        on conflict (currency, rate_date) do update
                            set buy_rate = excluded.buy_rate, mid_rate = excluded.mid_rate, sell_rate = excluded.sell_rate
                        """)
                .params(rate.currency(), rate.rateDate(), rate.buy(), rate.mid(), rate.sell())
                .update();
    }
}
