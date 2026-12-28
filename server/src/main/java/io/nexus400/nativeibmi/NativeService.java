package io.nexus400.nativeibmi;

import io.nexus400.core.command.Operation;
import java.time.Duration;
import java.util.EnumSet;
import java.util.Set;
import java.util.concurrent.locks.ReentrantLock;
import org.springframework.stereotype.Component;

/**
 * What the server knows about the service on the IBM i. Health checks arrive often and from many sides, so one round trip serves
 * all that ask within the interval.
 */
@Component
class NativeService {

    private final HealthProbe probe;
    private final Duration interval;
    private final ReentrantLock probing = new ReentrantLock();
    private final Set<Operation> missing = EnumSet.noneOf(Operation.class);
    private volatile Known known;
    /** Guarded by {@link #probing}. */
    private String lastBuild;

    private record Known(ServiceState state, long nanoTime) {
    }

    NativeService(HealthProbe probe, NativeProperties properties) {
        this.probe = probe;
        this.interval = properties.healthInterval();
    }

    /** At most as old as the interval, or as the round trip that somebody else is waiting for. */
    ServiceState state() {
        Known current = known;
        if (current != null && (isFresh(current) || probing.isLocked())) {
            return current.state();
        }
        probing.lock();
        try {
            if (known == null || !isFresh(known)) {
                ServiceState next = probe.run();
                forgetOperationsOfAnotherBuild(next);
                known = new Known(next, System.nanoTime());
            }
            return known.state();
        } finally {
            probing.unlock();
        }
    }

    private boolean isFresh(Known current) {
        return System.nanoTime() - current.nanoTime() < interval.toNanos();
    }

    /** A probe that failed names no build. That says nothing about the operations. */
    private void forgetOperationsOfAnotherBuild(ServiceState next) {
        if (next.buildId() == null || next.buildId().equals(lastBuild)) {
            return;
        }
        lastBuild = next.buildId();
        synchronized (missing) {
            missing.clear();
        }
    }

    /**
     * NX_PING does not say which operations the installed build offers. The server learns it when the program answers
     * NATIVE_OPERATION_UNSUPPORTED.
     */
    void operationIsMissing(Operation operation) {
        synchronized (missing) {
            missing.add(operation);
        }
    }

    Set<Operation> missingOperations() {
        synchronized (missing) {
            return missing.isEmpty() ? Set.of() : Set.copyOf(missing);
        }
    }

    /** Every operation that was not found missing, as long as the service can be used at all. */
    Set<Operation> offeredOperations() {
        if (!state().usable()) {
            return Set.of();
        }
        Set<Operation> offered = EnumSet.allOf(Operation.class);
        offered.removeAll(missingOperations());
        return offered;
    }
}
