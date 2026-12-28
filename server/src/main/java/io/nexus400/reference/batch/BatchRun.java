package io.nexus400.reference.batch;

/** @param attemptCount how often the run was started, this time included */
record BatchRun(String runId, Status status, int attemptCount) {

    enum Status { RUNNING, COMPLETED, FAILED }
}
