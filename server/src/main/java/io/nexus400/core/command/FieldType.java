package io.nexus400.core.command;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Collectors;

/** Field types of the operation catalogue. */
sealed interface FieldType {

    record Scalar(Kind kind) implements FieldType {
    }

    record Choice(List<String> values) implements FieldType {
    }

    record Rows(Map<String, FieldSpec> columns) implements FieldType {
    }

    enum Kind { REF, TEXT, INT, DATE, MONEY }

    /** Parses a type expression such as {@code ref}, {@code enum(A,B)} or {@code list(accountNo:ref,amount:money)}. */
    static FieldType parse(String expression) {
        int open = expression.indexOf('(');
        if (open < 0) {
            return new Scalar(Kind.valueOf(expression.toUpperCase(Locale.ROOT)));
        }
        String arguments = expression.substring(open + 1, expression.length() - 1);
        return switch (expression.substring(0, open)) {
            case "enum" -> new Choice(List.of(arguments.split(",")));
            case "list" -> new Rows(columns(arguments));
            default -> throw new IllegalStateException("Unknown field type " + expression);
        };
    }

    /** Splits on commas outside parentheses, because a column may itself be an enumeration. */
    private static Map<String, FieldSpec> columns(String arguments) {
        return Arrays.stream(arguments.split(",(?![^(]*\\))"))
                .map(column -> column.split(":", 2))
                .collect(Collectors.toMap(column -> column[0], column -> FieldSpec.parse(column[1]), (a, b) -> a, LinkedHashMap::new));
    }
}
