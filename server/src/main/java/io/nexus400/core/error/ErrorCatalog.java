package io.nexus400.core.error;

import java.util.EnumMap;
import java.util.List;
import java.util.Map;

/** Lookup of catalogue entries by symbol. Construction fails when code and catalogue disagree. */
public final class ErrorCatalog {

    private final Map<ErrorCode, ErrorDefinition> definitions = new EnumMap<>(ErrorCode.class);

    public ErrorCatalog(List<ErrorDefinition> entries) {
        entries.forEach(entry -> definitions.put(ErrorCode.valueOf(entry.symbol()), entry));
        for (ErrorCode code : ErrorCode.values()) {
            if (!definitions.containsKey(code)) {
                throw new IllegalStateException("Error catalogue has no entry for " + code);
            }
        }
    }

    public ErrorDefinition definition(ErrorCode code) {
        return definitions.get(code);
    }
}
