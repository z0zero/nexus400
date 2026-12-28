package io.nexus400.reference.account;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Issues customer file and account numbers without gaps. A series row stays locked until the transaction ends. */
@Repository
public class NumberSeries {

    private final JdbcClient jdbc;

    NumberSeries(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public String nextCifNo(String branch) {
        return branch + "%07d".formatted(next(cifSeries(branch)));
    }

    public String nextAccountNo(String branch, String accountClass) {
        return branch + accountClass + "%06d".formatted(next(accountSeries(branch, accountClass)));
    }

    /** Continues a series after a number that was loaded from outside. */
    public void continueAfterCif(String cifNo) {
        continueAfter(cifSeries(cifNo.substring(0, 3)), Long.parseLong(cifNo.substring(3)));
    }

    public void continueAfterAccount(String accountNo) {
        continueAfter(accountSeries(accountNo.substring(0, 3), accountNo.substring(3, 6)), Long.parseLong(accountNo.substring(6)));
    }

    private long next(String series) {
        return jdbc.sql("""
                        insert into number_series (series, last_number) values (?, 1)
                        on conflict (series) do update set last_number = number_series.last_number + 1
                        returning last_number
                        """)
                .param(series)
                .query(Long.class)
                .single();
    }

    private void continueAfter(String series, long number) {
        jdbc.sql("""
                        insert into number_series (series, last_number) values (?, ?)
                        on conflict (series) do update set last_number = greatest(number_series.last_number, excluded.last_number)
                        """)
                .params(series, number)
                .update();
    }

    private static String cifSeries(String branch) {
        return "CIF-" + branch;
    }

    private static String accountSeries(String branch, String accountClass) {
        return branch + "-" + accountClass;
    }
}
