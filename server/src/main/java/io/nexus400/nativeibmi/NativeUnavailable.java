package io.nexus400.nativeibmi;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;

/** The one answer while no IBM i connection exists. */
final class NativeUnavailable {

    static final String REASON = "No IBM i connection is configured.";

    private NativeUnavailable() {
    }

    static NxException refusal() {
        return new NxException(ErrorCode.NATIVE_UNAVAILABLE, null, REASON);
    }
}
