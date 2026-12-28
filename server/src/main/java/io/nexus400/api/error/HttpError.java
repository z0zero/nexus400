package io.nexus400.api.error;

import io.nexus400.core.error.ErrorDefinition;

/** Errors of the HTTP layer. Engines never raise them, so the contract keeps them in the OpenAPI document (x-http-errors). */
public enum HttpError {
    NOT_FOUND("NXB1006", 404, "The requested record was not found.", "Data yang diminta tidak ditemukan."),
    UNAUTHENTICATED("NXB1300", 401, "Sign in to continue.", "Masuk terlebih dahulu untuk melanjutkan.");

    private final ErrorDefinition definition;

    HttpError(String code, int http, String en, String id) {
        this.definition = new ErrorDefinition(code, name(), http, en, id);
    }

    public ErrorDefinition definition() {
        return definition;
    }
}
