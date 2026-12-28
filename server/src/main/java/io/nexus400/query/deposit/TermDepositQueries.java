package io.nexus400.query.deposit;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Rounding;
import io.nexus400.query.Filter;
import io.nexus400.query.PageRequest;
import io.nexus400.query.PageResult;
import io.nexus400.query.PagedQuery;
import io.nexus400.query.ReadDatabase;
import io.nexus400.query.deposit.TermDepositDetail.Projection;
import io.nexus400.rules.DepositCycle;
import io.nexus400.rules.InterestTax;
import java.math.BigDecimal;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class TermDepositQueries {

    private static final PagedQuery<TermDepositSummary> BY_MATURITY = new PagedQuery<>(TermDepositSummary.class,
            TermDepositSummary.COLUMNS, "v_term_deposit", "maturity_date, account_no");

    private final ReadDatabase database;
    private final Currency rupiah;

    TermDepositQueries(ReadDatabase database, Catalog catalog) {
        this.database = database;
        this.rupiah = catalog.baseCurrency();
    }

    public PageResult<TermDepositSummary> list(PageRequest page) {
        return database.read(jdbc -> BY_MATURITY.page(jdbc, new Filter(), page));
    }

    public Optional<TermDepositDetail> find(String accountNo) {
        return database.read(jdbc -> jdbc.sql("select " + TermDepositSummary.COLUMNS + " from v_term_deposit where account_no = ?")
                .param(accountNo)
                .query(TermDepositSummary.class)
                .optional()
                .map(deposit -> detail(jdbc, deposit)));
    }

    private TermDepositDetail detail(JdbcClient jdbc, TermDepositSummary deposit) {
        BigDecimal accrued = jdbc.sql("select accrued_interest from v_account where account_no = ?").param(deposit.accountNo())
                .query(BigDecimal.class).single();
        return new TermDepositDetail(deposit, accrued, "ACTIVE".equals(deposit.status()) ? projection(jdbc, deposit) : null);
    }

    private Projection projection(JdbcClient jdbc, TermDepositSummary deposit) {
        DepositCycle cycle = new DepositCycle(deposit.principal(), deposit.rate(), deposit.startDate(), deposit.maturityDate());
        BigDecimal gross = Rounding.round(cycle.accruedUntil(cycle.maturityDate()), rupiah);
        InterestTax interestTax = new InterestTax(parameter(jdbc, "tax.interest.ratePercent"), parameter(jdbc, "tax.interest.exemptUpTo"));
        BigDecimal tax = interestTax.on(gross, deposit.principal(), rupiah);
        return new Projection(gross, tax, gross.subtract(tax));
    }

    private static BigDecimal parameter(JdbcClient jdbc, String key) {
        return new BigDecimal(jdbc.sql("select parameter_value from v_parameter where parameter_key = ?").param(key)
                .query(String.class).single());
    }
}
