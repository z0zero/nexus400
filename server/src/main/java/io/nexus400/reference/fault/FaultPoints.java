package io.nexus400.reference.fault;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.sandbox.FaultPoint;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import org.springframework.stereotype.Component;

/** Armed sandbox faults. Every hit of an armed point breaks one command and uses up one count. Nothing is armed at startup. */
@Component
public class FaultPoints {

    private final Map<FaultPoint, Integer> armed = new ConcurrentHashMap<>();

    /** Breaks the next {@code remaining} commands that reach the point. Zero disarms it. */
    public void arm(FaultPoint point, int remaining) {
        armed.compute(point, (key, earlier) -> remaining == 0 ? null : remaining);
    }

    public void clear() {
        armed.clear();
    }

    public Map<FaultPoint, Integer> armed() {
        return Map.copyOf(armed);
    }

    public void hit(FaultPoint point) {
        if (armed.isEmpty()) {
            return;
        }
        AtomicBoolean fires = new AtomicBoolean();
        armed.computeIfPresent(point, (key, remaining) -> {
            fires.set(true);
            return remaining == 1 ? null : remaining - 1;
        });
        if (fires.get()) {
            throw new NxException(ErrorCode.FAULT_INJECTED, null, "Fault point " + point + ".");
        }
    }
}
