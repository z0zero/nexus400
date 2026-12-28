package io.nexus400.nativeibmi;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.Operation;
import io.nexus400.core.platform.NativeStatus.State;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

/** When the server asks the IBM i and what it remembers. The probe is a mock. */
class NativeServiceTest {

    private final HealthProbe probe = Mockito.mock(HealthProbe.class);

    private static ServiceState build(String buildId) {
        return new ServiceState(State.AVAILABLE, null, buildId, "7.5", "V7R5M0", LocalDate.of(2026, 1, 30), "OPEN", null);
    }

    private NativeService service(Duration interval) {
        NativeProperties given = JdbcStandIn.properties();
        return new NativeService(probe, new NativeProperties(given.host(), given.user(), given.password(), null, given.schema(), true,
                given.connectTimeout(), given.queryTimeout(), given.commandTimeout(), given.batchTimeout(), 4, interval, given.reset()));
    }

    @Test
    void oneRoundTripServesAllWhoAskWithinTheInterval() throws Exception {
        CountDownLatch asked = new CountDownLatch(1);
        Mockito.when(probe.run()).thenAnswer(call -> {
            asked.await(5, TimeUnit.SECONDS);
            return build("build-1");
        });
        NativeService service = service(Duration.ofMinutes(1));
        try (ExecutorService callers = Executors.newFixedThreadPool(16)) {
            List<Future<ServiceState>> answers = IntStream.range(0, 16).mapToObj(caller -> callers.submit(service::state)).toList();
            asked.countDown();
            for (Future<ServiceState> answer : answers) {
                assertThat(answer.get(10, TimeUnit.SECONDS).buildId()).isEqualTo("build-1");
            }
        }
        Mockito.verify(probe).run();
    }

    @Test
    void whileAProbeIsUnderWayTheLastAnswerIsGood() throws Exception {
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch finish = new CountDownLatch(1);
        Mockito.when(probe.run()).thenReturn(build("build-1")).thenAnswer(call -> {
            started.countDown();
            finish.await(10, TimeUnit.SECONDS);
            return build("build-2");
        });
        NativeService service = service(Duration.ZERO);
        service.state();
        try (ExecutorService prober = Executors.newSingleThreadExecutor()) {
            Future<ServiceState> second = prober.submit(service::state);
            assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
            assertThat(service.state().buildId()).isEqualTo("build-1");
            finish.countDown();
            assertThat(second.get(5, TimeUnit.SECONDS).buildId()).isEqualTo("build-2");
        }
    }

    @Test
    void anotherBuildMayOfferWhatTheLastOneLacked() {
        Mockito.when(probe.run()).thenReturn(build("build-1"), build("build-1"), build("build-2"));
        NativeService service = service(Duration.ZERO);
        service.state();
        service.operationIsMissing(Operation.BATCH_RUN);
        assertThat(service.offeredOperations()).doesNotContain(Operation.BATCH_RUN);
        assertThat(service.offeredOperations()).contains(Operation.BATCH_RUN);
    }

    /** An IBM i that is away for a moment has no build identifier, which says nothing about its operations. */
    @Test
    void aFailedProbeDoesNotForgetWhatIsMissing() {
        Mockito.when(probe.run()).thenReturn(build("build-1"), ServiceState.unusable(State.UNREACHABLE, "away", null), build("build-1"));
        NativeService service = service(Duration.ZERO);
        service.state();
        service.operationIsMissing(Operation.BATCH_RUN);
        assertThat(service.offeredOperations()).isEmpty();
        assertThat(service.offeredOperations()).isNotEmpty().doesNotContain(Operation.BATCH_RUN);
    }
}
