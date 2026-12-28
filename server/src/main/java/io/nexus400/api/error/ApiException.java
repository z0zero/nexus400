package io.nexus400.api.error;

/** A request the HTTP layer refuses by itself. */
public class ApiException extends RuntimeException {

    private static final long serialVersionUID = 1L;

    private final HttpError error;

    public ApiException(HttpError error) {
        super(error.name(), null, false, false);
        this.error = error;
    }

    public HttpError error() {
        return error;
    }
}
