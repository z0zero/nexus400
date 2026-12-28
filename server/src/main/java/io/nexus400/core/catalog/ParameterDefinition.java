package io.nexus400.core.catalog;

/** @param min smallest value of an INTEGER, otherwise null; {@code max} likewise */
public record ParameterDefinition(String key, String value, Type type, Integer min, Integer max, String description) {

    public enum Type { RATE, MONEY_IDR, INTEGER }
}
