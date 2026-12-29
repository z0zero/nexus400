package io.nexus400.sandbox;

import java.util.Map;

/** What a sandbox can do to the active engine. Exists only while the sandbox is enabled. */
public interface SandboxControl {

    /** Replaces all data with the core seed and disarms every fault. */
    SeedPosition reset(SeedOverrides overrides);

    /** Journals with a higher number were posted since the last reset. */
    long lastSeededJournal();

    /** Breaks the next {@code remaining} commands that reach the point. Zero disarms it. */
    void arm(FaultPoint point, int remaining);

    Map<FaultPoint, Integer> faults();
}
