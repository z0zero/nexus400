package io.nexus400.sandbox;

import java.time.LocalDate;

/** Where the bank stands right after a reset. */
public record SeedPosition(String seed, LocalDate businessDate, String dayState, long lastJournalNo) {

    public String lastReference() {
        return "NX" + lastJournalNo;
    }
}
