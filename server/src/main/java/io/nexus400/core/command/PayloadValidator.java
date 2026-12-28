package io.nexus400.core.command;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Money;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * Checks a payload against the operation catalogue and produces its canonical form: keys sorted, absent values omitted,
 * text trimmed and money in two decimals. Shape problems are reported before amount problems.
 */
public final class PayloadValidator {

    static final int MAX_TEXT = 140;
    static final int MAX_REF = 64;

    /** The only amounts that may be zero: a drawer can be counted empty. */
    private static final Map<Operation, Set<String>> ZERO_ALLOWED = Map.of(Operation.TILL_CLOSE, Set.of("countedAmount"));

    private static final String LINES = "lines";
    private static final int MIN_JOURNAL_LINES = 2;
    private static final int MAX_LINES = 500;

    /** Narrower than what Java calls whitespace, so that every engine trims the same characters. */
    private static final String WHITESPACE = " \t\n\r";
    private static final char LAST_CONTROL = 0x1F;
    private static final char DELETE = 0x7F;

    private final Map<Operation, Map<String, FieldSpec>> specs = new EnumMap<>(Operation.class);
    private final BigDecimal maxAmount;

    public PayloadValidator(Catalog catalog) {
        this.maxAmount = catalog.maxCommandAmount();
        for (Operation operation : Operation.values()) {
            Map<String, FieldSpec> fields = new LinkedHashMap<>();
            catalog.operation(operation.name()).payload().forEach((name, type) -> fields.put(name, FieldSpec.parse(type)));
            specs.put(operation, fields);
        }
    }

    public ObjectNode canonical(Operation operation, JsonNode payload) {
        if (payload == null || !payload.isObject()) {
            throw NxException.invalid(null, "The payload must be a JSON object.");
        }
        Map<String, JsonNode> amounts = new LinkedHashMap<>();
        ObjectNode shaped = object("", specs.get(operation), payload, amounts);
        requireLineCount(operation, shaped);
        Set<String> zeroAllowed = ZERO_ALLOWED.getOrDefault(operation, Set.of());
        amounts.forEach((path, node) -> requireAmount(path, node, zeroAllowed.contains(path)));
        return shaped;
    }

    private static void requireLineCount(Operation operation, ObjectNode payload) {
        int minimum = switch (operation) {
            case PAYROLL_BATCH -> 1;
            case GL_JOURNAL -> MIN_JOURNAL_LINES;
            default -> 0;
        };
        int lines = payload.path(LINES).size();
        if (lines < minimum || lines > MAX_LINES) {
            throw NxException.invalid(LINES, "Expected " + minimum + " to " + MAX_LINES + " lines.");
        }
    }

    private ObjectNode object(String prefix, Map<String, FieldSpec> fields, JsonNode source, Map<String, JsonNode> amounts) {
        source.propertyNames().stream().filter(name -> !fields.containsKey(name)).findFirst().ifPresent(name -> {
            throw NxException.invalid(prefix + name, "Unknown field.");
        });
        Map<String, JsonNode> sorted = new TreeMap<>();
        fields.forEach((name, spec) -> {
            String path = prefix + name;
            JsonNode value = source.get(name);
            if (absent(value)) {
                if (spec.required()) {
                    throw NxException.invalid(path, "Required.");
                }
                return;
            }
            sorted.put(name, value(path, spec.type(), value, amounts));
        });
        ObjectNode result = JsonNodeFactory.instance.objectNode();
        sorted.forEach(result::set);
        return result;
    }

    private static boolean absent(JsonNode value) {
        return value == null || value.isNull() || value.isString() && trimmed(value.stringValue()).isEmpty();
    }

    private JsonNode value(String path, FieldType type, JsonNode value, Map<String, JsonNode> amounts) {
        return switch (type) {
            case FieldType.Choice choice -> choice(path, choice.values(), value);
            case FieldType.Rows rows -> rows(path, rows, value, amounts);
            case FieldType.Scalar scalar -> switch (scalar.kind()) {
                case REF -> text(path, value, MAX_REF);
                case TEXT -> text(path, value, MAX_TEXT);
                case INT -> integer(path, value);
                case DATE -> date(path, value);
                case MONEY -> {
                    amounts.put(path, value);
                    yield canonicalAmount(value);
                }
            };
        };
    }

    private static JsonNode choice(String path, List<String> allowed, JsonNode value) {
        if (!value.isString() || !allowed.contains(value.stringValue())) {
            throw NxException.invalid(path, "Expected one of " + String.join(", ", allowed) + ".");
        }
        return value;
    }

    private JsonNode rows(String path, FieldType.Rows rows, JsonNode value, Map<String, JsonNode> amounts) {
        if (!value.isArray()) {
            throw NxException.invalid(path, "Expected a list.");
        }
        ArrayNode result = JsonNodeFactory.instance.arrayNode();
        for (int index = 0; index < value.size(); index++) {
            String rowPath = path + "[" + index + "]";
            if (!value.get(index).isObject()) {
                throw NxException.invalid(rowPath, "Expected an object.");
            }
            result.add(object(rowPath + ".", rows.columns(), value.get(index), amounts));
        }
        return result;
    }

    private static JsonNode text(String path, JsonNode value, int maxLength) {
        if (!value.isString()) {
            throw NxException.invalid(path, "Expected text.");
        }
        String text = trimmed(value.stringValue());
        if (text.codePointCount(0, text.length()) > maxLength || text.chars().anyMatch(PayloadValidator::isControl)) {
            throw NxException.invalid(path, "Expected at most " + maxLength + " printable characters.");
        }
        return JsonNodeFactory.instance.stringNode(text);
    }

    private static String trimmed(String text) {
        int start = 0;
        int end = text.length();
        while (start < end && WHITESPACE.indexOf(text.charAt(start)) >= 0) {
            start++;
        }
        while (end > start && WHITESPACE.indexOf(text.charAt(end - 1)) >= 0) {
            end--;
        }
        return text.substring(start, end);
    }

    private static boolean isControl(int character) {
        return character <= LAST_CONTROL || character == DELETE;
    }

    private static JsonNode integer(String path, JsonNode value) {
        if (!value.isIntegralNumber() || !value.canConvertToInt()) {
            throw NxException.invalid(path, "Expected a whole number.");
        }
        return JsonNodeFactory.instance.numberNode(value.intValue());
    }

    private static JsonNode date(String path, JsonNode value) {
        try {
            return JsonNodeFactory.instance.stringNode(LocalDate.parse(value.isString() ? value.stringValue() : "").toString());
        } catch (DateTimeParseException failure) {
            throw new NxException(ErrorCode.VALIDATION_FAILED, path, "Expected a date as yyyy-MM-dd.", failure);
        }
    }

    private static JsonNode canonicalAmount(JsonNode value) {
        return Money.parsePlain(value.isString() ? value.stringValue() : null)
                .<JsonNode>map(amount -> JsonNodeFactory.instance.stringNode(amount.toPlainString()))
                .orElse(value);
    }

    private void requireAmount(String path, JsonNode value, boolean zeroAllowed) {
        boolean valid = Money.parsePlain(value.isString() ? value.stringValue() : null)
                .filter(amount -> zeroAllowed || Money.isPositive(amount))
                .filter(amount -> amount.compareTo(maxAmount) <= 0)
                .isPresent();
        if (!valid) {
            throw NxException.onField(ErrorCode.AMOUNT_INVALID, path);
        }
    }
}
