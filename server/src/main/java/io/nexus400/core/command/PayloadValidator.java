package io.nexus400.core.command;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Money;
import io.nexus400.core.time.IsoDate;
import java.math.BigDecimal;
import java.time.format.DateTimeParseException;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * Checks a payload against the operation catalogue and produces its canonical form: keys sorted, absent values omitted,
 * text trimmed and money in two decimals. Of several problems the first is reported: unknown fields, then the fields in the order
 * of the catalogue with a list before its lines, then the amounts.
 */
public final class PayloadValidator {

    static final int MAX_TEXT = 140;
    static final int MAX_REF = 64;

    /** The only amounts that may be zero: a drawer can be counted empty. */
    private static final Map<Operation, Set<String>> ZERO_ALLOWED = Map.of(Operation.TILL_CLOSE, Set.of("countedAmount"));

    /** A journal has two sides. Any other list needs one line. */
    private static final Map<Operation, Integer> MIN_LINES = Map.of(Operation.GL_JOURNAL, 2);
    private static final int MAX_LINES = 500;

    /** Anything else is not repeated in an answer. */
    private static final Pattern FIELD_NAME = Pattern.compile("[A-Za-z0-9]{1,40}");

    /** Narrower than what Java calls whitespace, so that every engine trims the same characters. */
    private static final String WHITESPACE = " \t\n\r";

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
        Shape shape = new Shape(MIN_LINES.getOrDefault(operation, 1), new LinkedHashMap<>());
        ObjectNode shaped = shape.object("", specs.get(operation), payload);
        Set<String> zeroAllowed = ZERO_ALLOWED.getOrDefault(operation, Set.of());
        shape.amounts().forEach((path, node) -> requireAmount(path, node, zeroAllowed.contains(path)));
        return shaped;
    }

    /** Checks the shape of one payload and collects its amounts, because they are judged last. */
    private record Shape(int minLines, Map<String, JsonNode> amounts) {

        private ObjectNode object(String prefix, Map<String, FieldSpec> fields, JsonNode source) {
            requireKnown(prefix, fields.keySet(), source);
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
                sorted.put(name, value(path, spec.type(), value));
            });
            ObjectNode result = JsonNodeFactory.instance.objectNode();
            sorted.forEach(result::set);
            return result;
        }

        private static void requireKnown(String prefix, Set<String> fields, JsonNode source) {
            source.propertyNames().stream().filter(name -> !fields.contains(name) && !absent(source.get(name))).findFirst()
                    .ifPresent(name -> {
                        throw NxException.invalid(FIELD_NAME.matcher(name).matches() ? prefix + name : null, "Unknown field.");
                    });
        }

        private JsonNode value(String path, FieldType type, JsonNode value) {
            return switch (type) {
                case FieldType.Choice choice -> choice(path, choice.values(), value);
                case FieldType.Rows rows -> rows(path, rows, value);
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

        private JsonNode rows(String path, FieldType.Rows rows, JsonNode value) {
            if (!value.isArray() || value.size() < minLines || value.size() > MAX_LINES) {
                throw NxException.invalid(path, "Expected a list of " + minLines + " to " + MAX_LINES + " lines.");
            }
            ArrayNode result = JsonNodeFactory.instance.arrayNode();
            for (int index = 0; index < value.size(); index++) {
                String rowPath = path + "[" + index + "]";
                if (!value.get(index).isObject()) {
                    throw NxException.invalid(rowPath, "Expected an object.");
                }
                result.add(object(rowPath + ".", rows.columns(), value.get(index)));
            }
            return result;
        }
    }

    private static boolean absent(JsonNode value) {
        return value == null || value.isNull() || value.isString() && trimmed(value.stringValue()).isEmpty();
    }

    private static JsonNode choice(String path, List<String> allowed, JsonNode value) {
        if (!value.isString() || !allowed.contains(value.stringValue())) {
            throw NxException.invalid(path, "Expected one of " + String.join(", ", allowed) + ".");
        }
        return value;
    }

    private static JsonNode text(String path, JsonNode value, int maxLength) {
        if (!value.isString()) {
            throw NxException.invalid(path, "Expected text.");
        }
        String text = trimmed(value.stringValue());
        if (text.codePointCount(0, text.length()) > maxLength || text.chars().anyMatch(Character::isISOControl)) {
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

    private static JsonNode integer(String path, JsonNode value) {
        if (!value.isIntegralNumber() || !value.canConvertToInt()) {
            throw NxException.invalid(path, "Expected a whole number.");
        }
        return JsonNodeFactory.instance.numberNode(value.intValue());
    }

    private static JsonNode date(String path, JsonNode value) {
        try {
            return JsonNodeFactory.instance.stringNode(IsoDate.parse(value.isString() ? value.stringValue() : "").toString());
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
