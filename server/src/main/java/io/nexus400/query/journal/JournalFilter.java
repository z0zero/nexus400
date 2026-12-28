package io.nexus400.query.journal;

import java.time.LocalDate;

/** Search criteria. Absent ones are null. */
public record JournalFilter(LocalDate businessDate, String branch, String txnCode, String channel, JournalStatus status,
        String reference, String accountNo, String maker) {
}
