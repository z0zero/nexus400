package io.nexus400.core.command;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;

/** Why a command was refused. The text is chosen at the API from the error catalogue. */
public record CommandError(ErrorCode code, String field, String detail) {

    public static CommandError of(NxException refusal) {
        return new CommandError(refusal.code(), refusal.field(), refusal.detail());
    }
}
