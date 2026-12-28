package io.nexus400.nativeibmi;

import java.time.LocalDate;

/** What the installation on the IBM i offers for a sandbox. Every call fails with an NxException that says why. */
interface SandboxPrograms {

    /**
     * Runs CL program NXRESET, which empties the schema, loads the synthetic data again and opens a business day.
     *
     * @param businessDate the day to open, or null for the day of the data
     */
    void reset(LocalDate businessDate);

    /** The content of data area NXFAULT without trailing blanks. */
    String fault();

    void setFault(String value);
}
