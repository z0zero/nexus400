package io.nexus400.query.fx;

import io.nexus400.query.DateRange;
import io.nexus400.query.Filter;
import io.nexus400.query.KnownCodes;
import io.nexus400.query.PageRequest;
import io.nexus400.query.PageResult;
import io.nexus400.query.PagedQuery;
import io.nexus400.query.ReadDatabase;
import io.nexus400.query.system.CurrentBusinessDate;
import io.nexus400.rules.FxRules;
import java.time.LocalDate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class FxRateQueries {

    private static final PagedQuery<FxRateRecord> BY_CURRENCY =
            new PagedQuery<>(FxRateRecord.class, FxRateRecord.COLUMNS, "v_fx_rate r", "currency");
    private static final PagedQuery<FxRateRecord> NEWEST_FIRST =
            new PagedQuery<>(FxRateRecord.class, FxRateRecord.COLUMNS, "v_fx_rate", "rate_date desc, currency");

    private final ReadDatabase database;
    private final KnownCodes codes;

    FxRateQueries(ReadDatabase database, KnownCodes codes) {
        this.database = database;
        this.codes = codes;
    }

    /**
     * The latest rate of every currency on or before a date, however old it is.
     *
     * @param date null for the current business date
     */
    public PageResult<FxRate> latest(LocalDate date, PageRequest page) {
        return database.read(jdbc -> {
            LocalDate onDate = date == null ? CurrentBusinessDate.read(jdbc) : date;
            Filter filter = new Filter().matching(
                    "rate_date = (select max(o.rate_date) from v_fx_rate o where o.currency = r.currency and o.rate_date <= :date)",
                    "date", onDate);
            PageResult<FxRateRecord> rates = BY_CURRENCY.page(jdbc, filter, page);
            int maxAgeDays = maxAgeDays(jdbc);
            return new PageResult<>(rates.items().stream()
                    .map(rate -> new FxRate(rate, FxRules.usable(rate.rateDate(), onDate, maxAgeDays))).toList(),
                    rates.page(), rates.size(), rates.total());
        });
    }

    private static int maxAgeDays(JdbcClient jdbc) {
        return Integer.parseInt(jdbc.sql("select parameter_value from v_parameter where parameter_key = 'fx.rate.maxAgeDays'")
                .query(String.class).single());
    }

    /** @param currency null for all currencies */
    public PageResult<FxRateRecord> history(String currency, DateRange dates, PageRequest page) {
        codes.requireCurrency(currency);
        Filter filter = new Filter()
                .equal("currency", currency)
                .matching("rate_date >= :from", "from", dates.from())
                .matching("rate_date <= :to", "to", dates.to());
        return database.read(jdbc -> NEWEST_FIRST.page(jdbc, filter, page));
    }
}
