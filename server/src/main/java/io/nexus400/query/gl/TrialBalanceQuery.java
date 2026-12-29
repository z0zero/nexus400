package io.nexus400.query.gl;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.GlAccount;
import io.nexus400.core.money.Money;
import io.nexus400.query.KnownCodes;
import io.nexus400.query.ReadDatabase;
import io.nexus400.query.gl.TrialBalance.Row;
import io.nexus400.query.gl.TrialBalance.Total;
import io.nexus400.query.system.CurrentBusinessDate;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class TrialBalanceQuery {

    private record Movement(String gl, String currency, BigDecimal opening, BigDecimal debitTotal, BigDecimal creditTotal) {
    }

    private final ReadDatabase database;
    private final KnownCodes codes;
    private final Catalog catalog;

    TrialBalanceQuery(ReadDatabase database, KnownCodes codes, Catalog catalog) {
        this.database = database;
        this.codes = codes;
        this.catalog = catalog;
    }

    /**
     * @param businessDate null for the current one
     * @param branch null for the whole bank
     */
    public TrialBalance at(LocalDate businessDate, String branch) {
        codes.requireBranch(branch);
        return database.read(jdbc -> {
            LocalDate date = businessDate == null ? CurrentBusinessDate.read(jdbc) : businessDate;
            List<Row> rows = movements(jdbc, date, branch).stream().map(this::row).toList();
            List<Total> totals = rows.stream().collect(Collectors.groupingBy(Row::currency,
                            () -> new TreeMap<>(catalog.currencyOrder()), Collectors.toList()))
                    .entrySet().stream().map(currency -> total(currency.getKey(), currency.getValue())).toList();
            return new TrialBalance(date, branch, totals.stream().allMatch(total -> total.difference().signum() == 0), rows, totals);
        });
    }

    private static List<Movement> movements(JdbcClient jdbc, LocalDate date, String branch) {
        JdbcClient.StatementSpec query = jdbc.sql("""
                        select gl_code as gl, currency,
                               cast(sum(case when business_date < :date then debit_total - credit_total else 0 end) as decimal(19, 2)) as opening,
                               cast(sum(case when business_date = :date then debit_total else 0 end) as decimal(19, 2)) as debit_total,
                               cast(sum(case when business_date = :date then credit_total else 0 end) as decimal(19, 2)) as credit_total
                        from v_gl_movement
                        where business_date <= :date
                        """ + (branch == null ? "" : " and branch_code = :branch ") + """
                        group by currency, gl_code
                        order by currency, gl_code
                        """)
                .param("date", date);
        return (branch == null ? query : query.param("branch", branch)).query(Movement.class).list();
    }

    private Row row(Movement movement) {
        GlAccount account = catalog.glAccount(movement.gl());
        BigDecimal closing = movement.opening().add(movement.debitTotal()).subtract(movement.creditTotal());
        return new Row(movement.gl(), account.name(), account.glClass(), movement.currency(), movement.opening(), movement.debitTotal(),
                movement.creditTotal(), closing.max(Money.ZERO), closing.negate().max(Money.ZERO));
    }

    private static Total total(String currency, List<Row> rows) {
        BigDecimal closingDebit = sum(rows, Row::closingDebit);
        BigDecimal closingCredit = sum(rows, Row::closingCredit);
        return new Total(currency, sum(rows, Row::debitTotal), sum(rows, Row::creditTotal), closingDebit, closingCredit,
                closingDebit.subtract(closingCredit));
    }

    private static BigDecimal sum(List<Row> rows, Function<Row, BigDecimal> amount) {
        return rows.stream().map(amount).reduce(Money.ZERO, BigDecimal::add);
    }
}
