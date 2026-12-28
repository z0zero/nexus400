package io.nexus400.nativeibmi;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.query.ReadDatabase;
import io.nexus400.sandbox.CoreSeed;
import io.nexus400.sandbox.FaultPoint;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.sandbox.SeedOverrides;
import io.nexus400.sandbox.SeedPosition;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * The sandbox on the IBM i. Its data is replaced only by the documented CL program, never by statements of this server.
 *
 * <p>Data area NXFAULT holds one fault point and no counter. A point stays armed until it is disarmed, another one is armed or the
 * data is reset, so only one command at a time can be planned to fail.
 */
class NativeSandbox implements SandboxControl {

    private static final String NO_FAULT = " ";

    private final SandboxPrograms programs;
    private final NativeConnections connections;
    private final ReadDatabase database;
    private final SeedPosition seeded;

    NativeSandbox(SandboxPrograms programs, NativeConnections connections, ReadDatabase database) {
        this.programs = programs;
        this.connections = connections;
        this.database = database;
        CoreSeed seed = CoreSeed.load();
        this.seeded = new SeedPosition(seed.name(), seed.businessDate(), seed.dayState(), seed.nextReferenceNumber() - 1);
    }

    @Override
    public SeedPosition reset(SeedOverrides overrides) {
        if (!SeedOverrides.NONE.equals(overrides)) {
            throw new NxException(ErrorCode.NATIVE_OPERATION_UNSUPPORTED, "seedOverrides",
                    "NXRESET loads the core seed without changes.");
        }
        connections.closeIdle();
        programs.reset();
        requireSeed();
        return seeded;
    }

    /** The seed on the IBM i was generated from the contract when the installation was built, and that may be another version. */
    private void requireSeed() {
        SeedPosition found = database.read(jdbc -> new SeedPosition(seeded.seed(),
                jdbc.sql("select business_date from v_business_day").query(LocalDate.class).single(),
                jdbc.sql("select day_state from v_business_day").query(String.class).single(),
                jdbc.sql("select max(journal_no) from v_journal").query(Long.class).single()));
        if (!found.equals(seeded)) {
            throw new NxException(ErrorCode.NATIVE_UNAVAILABLE, null, "NXRESET loaded another seed than this server expects.");
        }
    }

    @Override
    public SeedPosition position() {
        return seeded;
    }

    @Override
    public void arm(FaultPoint point, int remaining) {
        if (remaining > 1) {
            throw new NxException(ErrorCode.NATIVE_OPERATION_UNSUPPORTED, "remaining",
                    "Data area NXFAULT has no counter. Use 1 to arm the point and 0 to disarm it.");
        }
        if (remaining == 1) {
            programs.setFault(point.name());
        } else if (faults().containsKey(point)) {
            programs.setFault(NO_FAULT);
        }
    }

    @Override
    public Map<FaultPoint, Integer> faults() {
        String armed = programs.fault();
        return Arrays.stream(FaultPoint.values())
                .filter(point -> point.name().equals(armed))
                .collect(Collectors.toMap(Function.identity(), point -> 1));
    }
}
