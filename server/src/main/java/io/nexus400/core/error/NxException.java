package io.nexus400.core.error;

/**
 * A command or query outcome that is described by the error catalogue.
 *
 * <p>Refusals are ordinary results in a bank, so no stack trace is captured unless there is a technical cause.
 */
public class NxException extends RuntimeException {

    private static final long serialVersionUID = 1L;

    private final ErrorCode code;
    private final String field;
    private final String detail;

    public NxException(ErrorCode code) {
        this(code, null, null);
    }

    public NxException(ErrorCode code, String field, String detail) {
        this(code, field, detail, null);
    }

    public NxException(ErrorCode code, String field, String detail, Throwable cause) {
        super(detail == null ? code.name() : code.name() + ": " + detail, cause, false, cause != null);
        this.code = code;
        this.field = field;
        this.detail = detail;
    }

    public static NxException onField(ErrorCode code, String field) {
        return new NxException(code, field, null);
    }

    public static NxException invalid(String field, String detail) {
        return new NxException(ErrorCode.VALIDATION_FAILED, field, detail);
    }

    public ErrorCode code() {
        return code;
    }

    /** The payload field the refusal refers to, or null. */
    public String field() {
        return field;
    }

    /** A short technical fact in English, or null. */
    public String detail() {
        return detail;
    }
}
