package io.nexus400.query.parameter;

import io.nexus400.query.ReadDatabase;
import java.util.List;
import org.springframework.stereotype.Repository;

@Repository
public class ParameterQueries {

    private final ReadDatabase database;

    ParameterQueries(ReadDatabase database) {
        this.database = database;
    }

    public List<ParameterInForce> inForce() {
        return database.read(jdbc -> jdbc.sql("select " + ParameterInForce.COLUMNS + " from v_parameter order by parameter_key")
                .query(ParameterInForce.class)
                .list());
    }
}
