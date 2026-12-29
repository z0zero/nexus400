package io.nexus400.reference.batch;

/** What became of one attempt to run a step. */
enum StepOutcome {
    COMPLETED,
    FAILED,
    /** A precheck refused the command. */
    REFUSED
}
