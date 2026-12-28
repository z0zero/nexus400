package io.nexus400.core.command;

/** A payload field: its type and whether it must be present. A trailing question mark marks an optional field. */
record FieldSpec(FieldType type, boolean required) {

    static FieldSpec parse(String expression) {
        boolean optional = expression.endsWith("?");
        String type = optional ? expression.substring(0, expression.length() - 1) : expression;
        return new FieldSpec(FieldType.parse(type), !optional);
    }
}
