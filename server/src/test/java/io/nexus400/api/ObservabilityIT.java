package io.nexus400.api;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalManagementPort;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.web.servlet.client.RestTestClient;

/** Health and metrics answer on the management port only. That needs real ports. */
@SandboxTest
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT, properties = "management.server.port=0")
class ObservabilityIT {

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;
    @LocalServerPort
    private int serverPort;
    @LocalManagementPort
    private int actuatorPort;

    private RestTestClient publicPort;
    private RestTestClient managementPort;

    @BeforeEach
    void connect() {
        publicPort = RestTestClient.bindToServer().baseUrl("http://127.0.0.1:" + serverPort).build();
        managementPort = RestTestClient.bindToServer().baseUrl("http://127.0.0.1:" + actuatorPort).build();
    }

    @Test
    void healthCoversEngineAndDatabase() {
        managementPort.get().uri("/actuator/health").exchange().expectStatus().isOk().expectBody()
                .jsonPath("$.components.engine.status").isEqualTo("UP")
                .jsonPath("$.components.db.status").isEqualTo("UP");
        managementPort.get().uri("/actuator/health/liveness").exchange().expectStatus().isOk();
        managementPort.get().uri("/actuator/health/readiness").exchange().expectStatus().isOk().expectBody()
                .jsonPath("$.components.engine.status").isEqualTo("UP");
        managementPort.get().uri("/actuator/info").exchange().expectStatus().isOk();
    }

    @Test
    void commandsAreCountedByOperationAndStatus() {
        bank.reset();
        String key = Bank.newKey();
        for (int attempt = 0; attempt < 2; attempt++) {
            api.command(Bank.TELLER, "transfer-internal", key, Bank.transferPayload("001400000001", "001400000002", "1.00")).expect(200);
        }
        String metrics = managementPort.get().uri("/actuator/prometheus").exchange().expectStatus().isOk()
                .expectBody(String.class).returnResult().getResponseBody();
        assertThat(metrics).contains("nexus_command_retries_total")
                .containsPattern("nexus_commands_seconds_count\\{[^}]*operation=\"TRANSFER_INTERNAL\",status=\"POSTED\"} [1-9]")
                .containsPattern("nexus_command_replays_total\\{[^}]*operation=\"TRANSFER_INTERNAL\"[^}]*} [1-9]");
    }

    @ParameterizedTest
    @ValueSource(strings = {"/actuator/health", "/actuator/info", "/actuator/prometheus", "/index.html"})
    void thePublicPortServesTheRestInterfaceOnly(String path) {
        publicPort.get().uri(path).exchange().expectStatus().isUnauthorized();
    }

    @Test
    void otherActuatorEndpointsStayClosed() {
        managementPort.get().uri("/actuator/env").exchange().expectStatus().isUnauthorized();
    }
}
