package io.nexus400.query;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** The conditions of a collection query. A condition without a value is left out. Values are always bound, never concatenated. */
public final class Filter {

    private final List<String> conditions = new ArrayList<>();
    private final Map<String, Object> values = new HashMap<>();

    public Filter equal(String column, Object value) {
        return matching(column + " = :" + column.replace('.', '_'), column.replace('.', '_'), value);
    }

    /** @param condition SQL that refers to the value as {@code :name} */
    public Filter matching(String condition, String name, Object value) {
        if (value != null) {
            conditions.add(condition);
            values.put(name, value);
        }
        return this;
    }

    String where() {
        return conditions.isEmpty() ? "" : " where " + String.join(" and ", conditions);
    }

    Map<String, Object> values() {
        return values;
    }
}
