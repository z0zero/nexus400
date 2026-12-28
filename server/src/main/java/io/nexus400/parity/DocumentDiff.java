package io.nexus400.parity;

import java.util.ArrayList;
import java.util.List;
import java.util.TreeSet;
import tools.jackson.databind.JsonNode;

/** Lists every place where two normalised documents differ. Which engine produced them is not compared. */
public final class DocumentDiff {

    private static final String PROVENANCE = "engine";

    private final List<String> differences = new ArrayList<>();

    private DocumentDiff() {
    }

    public static List<String> between(JsonNode expected, JsonNode actual) {
        DocumentDiff diff = new DocumentDiff();
        diff.compare("", expected, actual);
        return diff.differences;
    }

    private void compare(String path, JsonNode expected, JsonNode actual) {
        if (expected != null && actual != null && expected.isObject() && actual.isObject()) {
            TreeSet<String> names = new TreeSet<>(expected.propertyNames());
            names.addAll(actual.propertyNames());
            names.stream()
                    .filter(name -> !path.isEmpty() || !PROVENANCE.equals(name))
                    .forEach(name -> compare(path + "/" + name, expected.get(name), actual.get(name)));
        } else if (expected != null && actual != null && expected.isArray() && actual.isArray()) {
            for (int index = 0; index < Math.max(expected.size(), actual.size()); index++) {
                compare(path + "/" + index, expected.get(index), actual.get(index));
            }
        } else if (expected == null || !expected.equals(actual)) {
            differences.add(path + ": expected " + expected + ", got " + actual);
        }
    }
}
