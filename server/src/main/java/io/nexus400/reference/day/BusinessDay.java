package io.nexus400.reference.day;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import java.time.LocalDate;

public record BusinessDay(LocalDate businessDate, State state, LocalDate previousDate) {

    public enum State { OPEN, CLOSING, CLOSED, OPENING }

    public void requireOpen() {
        if (state != State.OPEN) {
            throw new NxException(ErrorCode.BUSINESS_DAY_CLOSED, null, businessDate + " is " + state + ".");
        }
    }
}
