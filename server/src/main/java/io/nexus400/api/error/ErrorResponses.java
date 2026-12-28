package io.nexus400.api.error;

import io.nexus400.api.web.Correlation;
import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.CommandError;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.ErrorDefinition;
import java.util.Locale;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;

/** Turns errors into the wire format, with the text in the language of the caller. */
@Component
public class ErrorResponses {

    private final Catalog catalog;

    ErrorResponses(Catalog catalog) {
        this.catalog = catalog;
    }

    public ResponseEntity<ErrorResponse> of(ErrorCode code, String field, String detail, Locale locale) {
        return of(catalog.error(code), field, detail, locale);
    }

    public ResponseEntity<ErrorResponse> of(HttpError error, Locale locale) {
        return of(error.definition(), null, null, locale);
    }

    private static ResponseEntity<ErrorResponse> of(ErrorDefinition definition, String field, String detail, Locale locale) {
        return ResponseEntity.status(definition.http())
                .body(new ErrorResponse(describe(definition, field, detail, locale), Correlation.id()));
    }

    /** The error of a command result, or null when the command succeeded. */
    public ErrorDetail describe(CommandError error, Locale locale) {
        return error == null ? null : describe(catalog.error(error.code()), error.field(), error.detail(), locale);
    }

    public ErrorDetail describe(HttpError error, Locale locale) {
        return describe(error.definition(), null, null, locale);
    }

    private static ErrorDetail describe(ErrorDefinition definition, String field, String detail, Locale locale) {
        return new ErrorDetail(definition.code(), definition.symbol(), definition.message(locale), field, detail);
    }
}
