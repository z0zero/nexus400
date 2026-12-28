package io.nexus400.api.error;

/** @param field payload field or parameter the error refers to, or null */
public record ErrorDetail(String code, String symbol, String message, String field, String detail) {
}
