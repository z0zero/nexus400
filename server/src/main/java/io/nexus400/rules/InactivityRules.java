package io.nexus400.rules;

import java.time.LocalDate;

/** When an account without customer transactions counts as unused. */
public final class InactivityRules {

    private InactivityRules() {
    }

    /**
     * The youngest last customer transaction whose day number on the business date is above the limit. The transaction date
     * itself is day 1.
     */
    public static LocalDate unusedSince(LocalDate businessDate, int afterDays) {
        return businessDate.minusDays(afterDays);
    }
}
