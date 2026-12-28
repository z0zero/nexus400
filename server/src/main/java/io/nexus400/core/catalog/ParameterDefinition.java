package io.nexus400.core.catalog;

public record ParameterDefinition(String key, String value, Type type, String description) {

    public enum Type { RATE, MONEY_IDR, INTEGER }
}
