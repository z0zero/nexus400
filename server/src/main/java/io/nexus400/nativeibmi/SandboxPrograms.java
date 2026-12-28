package io.nexus400.nativeibmi;

/** What the installation on the IBM i offers for a sandbox. Every call fails with an NxException that says why. */
interface SandboxPrograms {

    /** Runs CL program NXRESET, which empties the schema and loads the synthetic data again. */
    void reset();

    /** The content of data area NXFAULT without trailing blanks. */
    String fault();

    void setFault(String value);
}
