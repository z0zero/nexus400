package io.nexus400.reference.parameter;

import io.nexus400.core.catalog.ParameterDefinition;
import io.nexus400.rules.InterestTax;
import java.math.BigDecimal;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;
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

    /** Every value by key, as they were at one moment. */
    public Map<String, String> all() {
        return jdbc.sql("select parameter_key, parameter_value from parameter")
                .query((row, number) -> Map.entry(row.getString("parameter_key"), row.getString("parameter_value")))
                .stream().collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
    }

    /** The parameter with its present value, type and range. */
    public Optional<ParameterDefinition> find(String key) {
        return jdbc.sql("""
                        select parameter_key as key, parameter_value as value, parameter_type as type, min_value as min, max_value as max,
                               description
                        from parameter where parameter_key = ?
                        """)
                .param(key)
                .query(ParameterDefinition.class)
                .optional();
    }

    public void change(String key, String value, String userId) {
        jdbc.sql("update parameter set parameter_value = ?, updated_by = ?, updated_at = clock_timestamp() where parameter_key = ?")
                .params(value, userId, key)
                .update();
    }
}
