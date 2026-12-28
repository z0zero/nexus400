package io.nexus400.reference.parameter;

import io.nexus400.rules.InterestTax;
import java.math.BigDecimal;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Current parameter values. They change only through an approved PARAMETER_UPDATE. */
@Repository
public class ParameterStore {

    public static final String RETRY_MAX_ATTEMPTS = "retry.maxAttempts";

    private final JdbcClient jdbc;

    ParameterStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public int integer(String key) {
        return Integer.parseInt(value(key));
    }

    public BigDecimal decimal(String key) {
        return new BigDecimal(value(key));
    }

    public InterestTax interestTax() {
        return new InterestTax(decimal("tax.interest.ratePercent"), decimal("tax.interest.exemptUpTo"));
    }

    private String value(String key) {
        return jdbc.sql("select parameter_value from parameter where parameter_key = ?").param(key).query(String.class).single();
    }
}
