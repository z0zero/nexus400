package io.nexus400.sandbox;

import java.time.LocalDate;

/**
 * Changes applied to the seed while loading it.
 *
 * @param businessDate moves the open business day only, or null; everything seeded keeps its own dates
 */
public record SeedOverrides(LocalDate businessDate) {

    public static final SeedOverrides NONE = new SeedOverrides(null);
}
