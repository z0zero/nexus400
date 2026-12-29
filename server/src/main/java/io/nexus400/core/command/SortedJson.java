package io.nexus400.core.command;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/** One text for JSON documents that mean the same: keys sorted by code point on every level, null members left out, no white space. */
public final class SortedJson {

    private SortedJson() {
    }

    public static String text(JsonNode document) {
        return sorted(document).toString();
    }

    /** False for a document with half of a surrogate pair, which would be written as a question mark. */
    static boolean hasUtf8Form(JsonNode document) {
        return StandardCharsets.UTF_8.newEncoder().canEncode(document.toString());
    }

    private static JsonNode sorted(JsonNode node) {
        if (node.isObject()) {
            ObjectNode result = JsonNodeFactory.instance.objectNode();
            node.properties().stream()
                    .filter(member -> !member.getValue().isNull())
                    .sorted(Map.Entry.comparingByKey(SortedJson::byCodePoint))
                    .forEach(member -> result.set(member.getKey(), sorted(member.getValue())));
            return result;
        }
        if (node.isArray()) {
            ArrayNode result = JsonNodeFactory.instance.arrayNode();
            node.forEach(element -> result.add(sorted(element)));
            return result;
        }
        return node;
    }

    /** The order of UTF-8 bytes too. The natural order of strings is another one, because it compares the halves of a surrogate pair. */
    private static int byCodePoint(String left, String right) {
        for (int index = 0; index < Math.min(left.length(), right.length()); index++) {
            if (left.charAt(index) != right.charAt(index)) {
                return Integer.compare(left.codePointAt(index), right.codePointAt(index));
            }
        }
        return Integer.compare(left.length(), right.length());
    }
}
