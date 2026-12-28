package io.nexus400.api.error;

import io.nexus400.api.web.Correlation;
import io.nexus400.api.web.ExecutionModeFilter;
import io.nexus400.core.command.ExecutionMode;
import io.nexus400.core.error.ErrorCode;
import java.io.IOException;
import java.io.UncheckedIOException;
import org.apache.catalina.connector.Request;
import org.apache.catalina.connector.Response;
import org.apache.catalina.valves.ErrorReportValve;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.servlet.LocaleResolver;

/**
 * Writes the error of the contract where Tomcat would write a page. Requests end here that are too broken to reach a filter, and
 * those a filter refuses by status alone.
 */
class ContainerErrors extends ErrorReportValve {

    private final ErrorResponses responses;
    private final ErrorWriter writer;
    private final LocaleResolver locales;
    private final ExecutionMode mode;

    ContainerErrors(ErrorResponses responses, ErrorWriter writer, LocaleResolver locales, ExecutionMode mode) {
        this.responses = responses;
        this.writer = writer;
        this.locales = locales;
        this.mode = mode;
    }

    @Override
    protected void report(Request request, Response response, Throwable failure) {
        if (response.getStatus() < HttpStatus.BAD_REQUEST.value() || response.getContentWritten() > 0 || !response.setErrorReported()) {
            return;
        }
        response.setHeader(ExecutionModeFilter.HEADER, mode.name());
        response.setHeader(Correlation.HEADER, Correlation.begin(response.getHeader(Correlation.HEADER)));
        try {
            ErrorResponse error = responses.of(code(response.getStatus()), null, null, locales.resolveLocale(request)).getBody();
            writer.write(response, ResponseEntity.status(response.getStatus()).body(error));
        } catch (IOException gone) {
            throw new UncheckedIOException(gone);
        } finally {
            Correlation.end();
        }
    }

    private static ErrorCode code(int status) {
        if (status >= HttpStatus.INTERNAL_SERVER_ERROR.value()) {
            return ErrorCode.INTERNAL_ERROR;
        }
        return status == HttpStatus.NOT_FOUND.value() ? ErrorCode.NOT_FOUND : ErrorCode.VALIDATION_FAILED;
    }
}
