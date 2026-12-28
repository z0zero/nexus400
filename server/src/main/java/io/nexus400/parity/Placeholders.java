package io.nexus400.parity;

import java.util.HashMap;
import java.util.Map;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/** Fills values such as ${transfer.reference} or ${deposit.result.riskFlags.0} from the results of earlier steps. */
final class Placeholders {

    private static final Pattern PLACEHOLDER = Pattern.compile("\\$\\{([^.}]+)\\.([^}]+)}");

    private final Map<String, JsonNode> results = new HashMap<>();

    void remember(String stepId, JsonNode result) {
        results.put(stepId, result);
    }

    JsonNode resolve(JsonNode value) {
        if (value.isObject()) {
            ObjectNode resolved = JsonNodeFactory.instance.objectNode();
            value.properties().forEach(entry -> resolved.set(entry.getKey(), resolve(entry.getValue())));
            return resolved;
        }
        if (value.isArray()) {
            ArrayNode resolved = JsonNodeFactory.instance.arrayNode();
            value.forEach(element -> resolved.add(resolve(element)));
            return resolved;
        }
        return value.isString()
                ? JsonNodeFactory.instance.stringNode(PLACEHOLDER.matcher(value.stringValue()).replaceAll(this::lookup))
                : value;
    }

    private String lookup(MatchResult placeholder) {
        JsonNode found = results.get(placeholder.group(1));
        for (String part : placeholder.group(2).split("\\.")) {
            found = part.chars().allMatch(Character::isDigit) ? found.required(Integer.parseInt(part)) : found.required(part);
        }
        return found.stringValue();
    }
}
