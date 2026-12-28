package io.nexus400.nativeibmi;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.zaxxer.hikari.HikariDataSource;
import io.nexus400.core.catalog.CatalogLoader;
import io.nexus400.core.command.Channel;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.platform.NativeStatus.State;
import io.nexus400.query.ReadDatabase;
import io.nexus400.support.SandboxTest;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.IntStream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;

/** The whole adapter over a real driver and network, see {@link PostgresStandIn}. NATIVE VERIFICATION PENDING. */
@SandboxTest
class NativeAdapterOnPostgresStandInIT {

    @Autowired
    private PostgreSQLContainer container;
    @Autowired
    private ReadDatabase referenceDatabase;

    private NativeConnections connections;
    private NativeProperties properties;
    private NativeEngine engine;

    @BeforeAll
    static void install(@Autowired JdbcClient jdbc) {
        PostgresStandIn.install(jdbc);
    }

    @AfterAll
    static void remove(@Autowired JdbcClient jdbc) {
        PostgresStandIn.remove(jdbc);
    }

    @BeforeEach
    void connect() {
        connect(PostgresStandIn.SCHEMA);
    }

    private void connect(String schema) {
        Duration second = Duration.ofSeconds(1);
        properties = new NativeProperties("stand-in", "stand-in", "stand-in", null, schema, true, second, second, second, second, 2,
                second, JdbcStandIn.properties().reset());
        connections = new NativeConnections(NativeConnections.pool(PostgresStandIn.dataSource(container), properties));
        engine = new NativeEngine(new CommandProcedure(connections, properties), new EnvelopeReader(CatalogLoader.load()),
                new NativeService(new HealthProbe(connections, properties), properties));
    }

    @AfterEach
    void disconnect() {
        connections.destroy();
    }

    @Test
    void allValuesArriveInTheirPlaceAndCharacterSet() {
        JsonNode payload = JsonNodeFactory.instance.objectNode().put("amount", "500000.00").put("narrative", "Caf\u00e9 \u20ac \u6f22");
        CommandResult result = engine.execute(new CommandRequest(Operation.TRANSFER_INTERNAL, Channel.TELLER, Envelopes.teller(),
                Envelopes.KEY, payload, "corr-1"));

        assertThat(result.status()).isEqualTo(CommandStatus.POSTED);
        assertThat(result.requestKey()).isEqualTo(Envelopes.KEY);
        assertThat(result.correlationId()).isEqualTo("corr-1");
        assertThat(result.result().required("channel").stringValue()).isEqualTo("TELLER");
        assertThat(result.result().required("user").stringValue()).isEqualTo("TELLER01");
        assertThat(result.result().required("language").stringValue()).isEqualTo("en");
        assertThat(result.result().required("payload")).isEqualTo(payload);
    }

    @Test
    void whatIsAbsentArrivesAsNull() {
        CommandResult result = engine.execute(
                new CommandRequest(Operation.TRANSFER_INTERNAL, null, Envelopes.teller(), Envelopes.KEY, null, "corr-1"));
        assertThat(result.result().required("channel").isNull()).isTrue();
        assertThat(result.result().required("payload").isNull()).isTrue();
    }

    @Test
    void aCommandThatTakesTooLongHasAnUnknownOutcome() {
        CommandResult result = engine.execute(Envelopes.request(Operation.BATCH_RUN));
        assertUnknown(result);
        assertThat(result.error().detail()).endsWith("The IBM i did not answer in time.");
        assertThat(engine.execute(Envelopes.transfer()).status()).as("the broken connection is replaced").isEqualTo(CommandStatus.POSTED);
    }

    @Test
    void aConnectionThatEndsDuringTheCallHasAnUnknownOutcome() {
        assertUnknown(engine.execute(Envelopes.request(Operation.REVERSAL)));
        assertThat(engine.execute(Envelopes.transfer()).status()).isEqualTo(CommandStatus.POSTED);
    }

    @Test
    void aProgramThatEndsAbnormallyHasAnUnknownOutcome() {
        assertUnknown(engine.execute(Envelopes.request(Operation.RECONCILE)));
    }

    private static void assertUnknown(CommandResult result) {
        assertThat(result.status()).isEqualTo(CommandStatus.FAILED);
        assertThat(result.error().code()).isEqualTo(ErrorCode.NATIVE_UNAVAILABLE);
        assertThat(result.error().detail()).startsWith(NativeEngine.OUTCOME_UNKNOWN);
        assertThat(result.requestKey()).isEqualTo(Envelopes.KEY);
    }

    @Test
    void aMissingProcedureMeansThatNothingWasSent() {
        connections.destroy();
        connect("PUBLIC");
        assertThat(engine.execute(Envelopes.transfer()).error().detail()).startsWith(NativeEngine.NOT_SENT);
        assertThat(engine.info().available()).isFalse();
    }

    @Test
    void manyCommandsShareThePoolAndOneThatFindsNoConnectionIsNotSent() throws Exception {
        try (ExecutorService callers = Executors.newFixedThreadPool(16)) {
            List<Future<CommandResult>> quick = IntStream.range(0, 64).mapToObj(n -> callers.submit(() -> engine.execute(Envelopes.transfer())))
                    .toList();
            for (Future<CommandResult> answer : quick) {
                assertThat(answer.get().status()).isEqualTo(CommandStatus.POSTED);
            }
            // Two connections, both busy for longer than a caller waits for one.
            try (var first = connections.open(); var second = connections.open()) {
                CommandResult refused = engine.execute(Envelopes.transfer());
                assertThat(first.isClosed() || second.isClosed()).isFalse();
                assertThat(refused.error().detail()).isEqualTo(NativeEngine.NOT_SENT + "All connections to the IBM i are in use.");
            }
        }
    }

    @Test
    void theProbeComparesTheSharedViews() {
        ServiceState state = new HealthProbe(connections, properties).run();
        assertThat(state.problem()).isNull();
        assertThat(state.state()).isEqualTo(State.AVAILABLE);
        assertThat(state.buildId()).isEqualTo("stand-in");
        assertThat(state.dayState()).isNotBlank();
        assertThat(state.osRelease()).as("no release of IBM i is made up").isNull();
    }

    @Test
    void readsUseTheSharedViewsAndNeverAnotherDatabase() {
        ReadDatabase database = new NativeReadDatabase(connections);
        String accounts = "select account_no from v_account order by account_no offset ? rows fetch next ? rows only";
        List<String> page = database.read(jdbc -> jdbc.sql(accounts).param(1).param(2).query(String.class).list());
        assertThat(page).hasSize(2)
                .isEqualTo(referenceDatabase.read(jdbc -> jdbc.sql(accounts).param(1).param(2).query(String.class).list()));

        assertThatThrownBy(() -> database.read(jdbc -> jdbc.sql("select 1 from v_not_there").query(Integer.class).single()))
                .isInstanceOfSatisfying(NxException.class, failure -> assertThat(failure.code()).isEqualTo(ErrorCode.NATIVE_UNAVAILABLE));
        ((HikariDataSource) connections.dataSource()).close();
        assertThatThrownBy(() -> database.read(jdbc -> jdbc.sql(accounts).param(0).param(1).query(String.class).list()))
                .isInstanceOfSatisfying(NxException.class, failure -> assertThat(failure.code()).isEqualTo(ErrorCode.NATIVE_UNAVAILABLE));
    }

    /** A query that Java refuses, such as an account that does not exist, is no failure of the IBM i. */
    @Test
    void aRefusalInsideAReadStaysWhatItIs() {
        ReadDatabase database = new NativeReadDatabase(connections);
        assertThatThrownBy(() -> database.read(jdbc -> {
            throw new NxException(ErrorCode.NOT_FOUND);
        })).isInstanceOfSatisfying(NxException.class, refusal -> assertThat(refusal.code()).isEqualTo(ErrorCode.NOT_FOUND));
    }
}
