package io.nexus400.query.journal;

import io.nexus400.query.CodePatterns;
import jakarta.validation.constraints.Pattern;
import java.time.LocalDate;

/** Search criteria. Absent ones are null. */
public record JournalFilter(
        LocalDate businessDate,
        @Pattern(regexp = CodePatterns.BRANCH) String branch,
        @Pattern(regexp = CodePatterns.TXN_CODE) String txnCode,
        @Pattern(regexp = CodePatterns.CHANNEL) String channel,
        JournalStatus status,
        @Pattern(regexp = CodePatterns.JOURNAL) String reference,
        @Pattern(regexp = CodePatterns.ACCOUNT) String accountNo,
        @Pattern(regexp = CodePatterns.USER) String maker) {
}
