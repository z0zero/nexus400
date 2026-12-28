package io.nexus400.nativeibmi;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.nexus400.core.catalog.CatalogLoader;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.query.ReadDatabase;
import io.nexus400.sandbox.FaultPoint;
import io.nexus400.sandbox.SeedOverrides;
import io.nexus400.sandbox.SeedPosition;
import java.time.LocalDate;
import java.util.Map;
import java.util.function.Function;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentMatchers;
import org.mockito.InOrder;
import org.mockito.Mockito;
import org.springframework.jdbc.core.simple.JdbcClient;

/** The sandbox around mocks of the programs. Neither NXRESET nor NXFAULT was used: NATIVE VERIFICATION PENDING. */
class NativeSandboxTest {

    private static final SeedPosition CORE = new SeedPosition("core", LocalDate.of(2026, 1, 30), "OPEN", 40018);

    private final SandboxPrograms programs = Mockito.mock(SandboxPrograms.class);
    private final NativeConnections connections = Mockito.mock(NativeConnections.class);
    private final ReadDatabase database = Mockito.mock(ReadDatabase.class);
    private final NativeSandbox sandbox = new NativeSandbox(programs, connections, database, CatalogLoader.load());

    @BeforeEach
    void noFaultIsArmed() {
        Mockito.when(programs.fault()).thenReturn("");
    }

    private void loaded(SeedPosition found) {
        Mockito.when(database.read(ArgumentMatchers.<Function<JdbcClient, SeedPosition>>any())).thenReturn(found);
    }

    /** NXRESET refuses while a job of this server has a ledger table open. */
    @Test
    void aResetFreesTheTablesBeforeItCallsTheProgram() {
        loaded(CORE);
        assertThat(sandbox.reset(SeedOverrides.NONE)).isEqualTo(CORE);
        InOrder order = Mockito.inOrder(connections, programs);
        order.verify(connections).closeIdle();
        order.verify(programs).reset(null);
        assertThat(sandbox.lastSeededJournal()).isEqualTo(40018);
    }

    @Test
    void anotherSeedIsNotAcceptedAsTheCoreSeed() {
        loaded(new SeedPosition("core", LocalDate.of(2026, 1, 30), "OPEN", 40017));
        assertThatThrownBy(() -> sandbox.reset(SeedOverrides.NONE)).isInstanceOfSatisfying(NxException.class,
                refusal -> assertThat(refusal.code()).isEqualTo(ErrorCode.NATIVE_UNAVAILABLE));
    }

    @Test
    void theProgramOpensTheRequestedDay() {
        SeedPosition february = new SeedPosition("core", LocalDate.of(2026, 2, 27), "OPEN", 40018);
        loaded(february);
        assertThat(sandbox.reset(new SeedOverrides(february.businessDate()))).isEqualTo(february);
        Mockito.verify(programs).reset(february.businessDate());
    }

    /** An older NXRESET ignores the fourth parameter. */
    @Test
    void anotherDayThanTheRequestedOneIsNotAccepted() {
        loaded(CORE);
        assertThatThrownBy(() -> sandbox.reset(new SeedOverrides(LocalDate.of(2026, 2, 27)))).isInstanceOfSatisfying(NxException.class,
                refusal -> assertThat(refusal.code()).isEqualTo(ErrorCode.NATIVE_UNAVAILABLE));
    }

    /** 2026-01-01 is a holiday, 2025-12-31 a business day before the seeded deposit and 2026-02-28 a Saturday. */
    @ParameterizedTest
    @ValueSource(strings = {"2025-12-31", "2026-01-01", "2026-02-28"})
    void aDayThatCannotBeOpenedIsRefusedBeforeAnythingIsDeleted(LocalDate day) {
        assertThatThrownBy(() -> sandbox.reset(new SeedOverrides(day))).isInstanceOfSatisfying(NxException.class, refusal -> {
            assertThat(refusal.code()).isEqualTo(ErrorCode.VALIDATION_FAILED);
            assertThat(refusal.field()).isEqualTo("seedOverrides.businessDate");
        });
        Mockito.verifyNoInteractions(programs, connections);
    }

    @Test
    void oneFaultPointCanBeArmed() {
        sandbox.arm(FaultPoint.BEFORE_COMMIT, 1);
        Mockito.verify(programs).setFault("BEFORE_COMMIT");
        Mockito.when(programs.fault()).thenReturn("BEFORE_COMMIT");
        assertThat(sandbox.faults()).isEqualTo(Map.of(FaultPoint.BEFORE_COMMIT, 1));

        sandbox.arm(FaultPoint.AFTER_DEBIT, 0);
        Mockito.verify(programs, Mockito.never()).setFault(" ");
        sandbox.arm(FaultPoint.BEFORE_COMMIT, 0);
        Mockito.verify(programs).setFault(" ");
    }

    @Test
    void aCounterTheDataAreaCannotHoldIsRefused() {
        assertThatThrownBy(() -> sandbox.arm(FaultPoint.AFTER_DEBIT, 2)).isInstanceOfSatisfying(NxException.class,
                refusal -> assertThat(refusal.code()).isEqualTo(ErrorCode.NATIVE_OPERATION_UNSUPPORTED));
        Mockito.verifyNoInteractions(programs);
    }

    /** The HOLD points of the lock test are set by an operator and have no counterpart in the contract. */
    @Test
    void aPointThatTheContractDoesNotKnowIsNotReported() {
        Mockito.when(programs.fault()).thenReturn("HOLD_AFTER_DEBIT");
        assertThat(sandbox.faults()).isEmpty();
    }
}
