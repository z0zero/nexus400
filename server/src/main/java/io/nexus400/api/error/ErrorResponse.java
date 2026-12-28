package io.nexus400.api.error;

/** Body of every failed query, sign-in and sandbox request. Commands use their own envelope. */
public record ErrorResponse(ErrorDetail error, String correlationId) {
}
