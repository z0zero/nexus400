package io.nexus400.sandbox;

import java.time.LocalDate;

/** Where the bank stood after the last reset. Journals with a higher number than the last one were posted since. */
public record SeedPosition(String seed, LocalDate businessDate, String dayState, long lastJournalNo) {

    public String lastReference() {
        return "NX" + lastJournalNo;
    }
}
