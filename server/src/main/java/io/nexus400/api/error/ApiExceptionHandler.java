package io.nexus400.api.error;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import java.util.Locale;
import org.apache.tomcat.util.http.InvalidParameterException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.web.firewall.RequestRejectedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

/** Every failure outside the command pipeline ends here. Unexpected ones are logged and answered without details. */
@RestControllerAdvice
class ApiExceptionHandler {

    private static final Logger LOG = LoggerFactory.getLogger(ApiExceptionHandler.class);

    private static final String NOT_ALLOWED = "The value is not allowed here.";

    private final ErrorResponses responses;

    ApiExceptionHandler(ErrorResponses responses) {
        this.responses = responses;
    }

    @ExceptionHandler
    ResponseEntity<ErrorResponse> refused(NxException refusal, Locale locale) {
        return responses.of(refusal.code(), refusal.field(), refusal.detail(), locale);
    }

    @ExceptionHandler
    ResponseEntity<ErrorResponse> forbidden(AccessDeniedException refusal, Locale locale) {
        return responses.of(ErrorCode.FORBIDDEN, null, null, locale);
    }

    @ExceptionHandler
    ResponseEntity<ErrorResponse> unknownPath(NoResourceFoundException refusal, Locale locale) {
        return responses.of(ErrorCode.NOT_FOUND, null, null, locale);
    }

    @ExceptionHandler
    ResponseEntity<ErrorResponse> invalidParameter(HandlerMethodValidationException refusal, Locale locale) {
        var parameter = refusal.getParameterValidationResults().getFirst();
        return invalid(parameter.getMethodParameter().getParameterName(), parameter.getResolvableErrors().getFirst().getDefaultMessage(),
                locale);
    }

    @ExceptionHandler
    ResponseEntity<ErrorResponse> invalidParameter(MethodArgumentTypeMismatchException refusal, Locale locale) {
        return invalid(refusal.getName(), NOT_ALLOWED, locale);
    }

    @ExceptionHandler
    ResponseEntity<ErrorResponse> invalidBody(MethodArgumentNotValidException refusal, Locale locale) {
        var field = refusal.getFieldErrors().getFirst();
        // The message of a failed conversion names Java classes.
        return invalid(field.getField(), field.isBindingFailure() ? NOT_ALLOWED : field.getDefaultMessage(), locale);
    }

    @ExceptionHandler
    ResponseEntity<ErrorResponse> unreadableBody(HttpMessageNotReadableException refusal, Locale locale) {
        return invalid(null, "The body does not match the documented schema.", locale);
    }

    /** Tomcat and the firewall look at parameters and header names only when somebody asks for them. */
    @ExceptionHandler({InvalidParameterException.class, RequestRejectedException.class})
    ResponseEntity<ErrorResponse> malformedRequest(Locale locale) {
        return invalid(null, null, locale);
    }

    private ResponseEntity<ErrorResponse> invalid(String field, String detail, Locale locale) {
        return responses.of(ErrorCode.VALIDATION_FAILED, field, detail, locale);
    }

    @ExceptionHandler
    ResponseEntity<ErrorResponse> anythingElse(Exception failure, Locale locale) {
        if (failure instanceof org.springframework.web.ErrorResponse described && described.getStatusCode().is4xxClientError()) {
            return keepingStatus(described.getStatusCode(), locale);
        }
        LOG.error("Request failed unexpectedly", failure);
        return responses.of(ErrorCode.INTERNAL_ERROR, null, null, locale);
    }

    /** Wrong method or media type: the status is more precise than the catalogue. */
    private ResponseEntity<ErrorResponse> keepingStatus(HttpStatusCode status, Locale locale) {
        return ResponseEntity.status(status).body(invalid(null, null, locale).getBody());
    }
}
