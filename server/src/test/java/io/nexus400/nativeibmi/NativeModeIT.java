package io.nexus400.nativeibmi;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import java.util.Arrays;
import java.util.List;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalManagementPort;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.client.RestTestClient;

/** Native mode without an IBM i. It starts without PostgreSQL, says what is missing and never answers with another engine. */
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT, properties = {"nexus.engine=native", "management.server.port=0"})
@AutoConfigureMockMvc
@ActiveProfiles("sandbox")
@Import(Api.class)
class NativeModeIT {

    @Autowired
    private ApplicationContext context;
    @Autowired
    private Api api;
    @LocalManagementPort
    private int managementPort;

    @Test
    void noBeanOfTheReferenceEngineExists() {
        List<String> foreign = Arrays.stream(context.getBeanDefinitionNames())
                .map(context::getType)
                .filter(type -> type != null && type.getName().startsWith("io.nexus400.reference"))
                .map(Class::getName)
                .toList();
        assertThat(foreign).isEmpty();
        assertThat(context.getBeanNamesForType(DataSource.class)).isEmpty();
        assertThat(context.getBeanNamesForType(Flyway.class)).isEmpty();
    }

    @Test
    void healthIsDownAndTheProcessStaysAlive() {
        RestTestClient management = RestTestClient.bindToServer().baseUrl("http://127.0.0.1:" + managementPort).build();
        management.get().uri("/actuator/health").exchange().expectStatus().isEqualTo(503).expectBody()
                .jsonPath("$.components.engine.status").isEqualTo("DOWN");
        management.get().uri("/actuator/health").headers(headers -> headers.setBearerAuth(api.token("OPER01"))).exchange()
                .expectStatus().isEqualTo(503).expectBody()
                .jsonPath("$.components.ibmi.details.state").isEqualTo("NOT_CONFIGURED")
                .jsonPath("$.components.ibmi.details.reason").value(reason -> assertThat(reason).asString().contains("NEXUS_NATIVE_HOST"));
        management.get().uri("/actuator/health/readiness").exchange().expectStatus().isEqualTo(503);
        management.get().uri("/actuator/health/liveness").exchange().expectStatus().isOk();
    }

    @Test
    void commandsAndQueriesFailVisibly() {
        Api.Answer refused = api.command("TELLER01", "transfer-internal", Bank.newKey(),
                Bank.transferPayload("001400000001", "001400000002", "500000.00")).expectError(503, "NATIVE_UNAVAILABLE");
        assertThat(refused.text("/status")).isEqualTo("FAILED");
        assertThat(refused.text("/executionMode")).isEqualTo("NATIVE");
        assertThat(refused.text("/error/detail")).isEqualTo("The command was not sent. No IBM i connection is configured. Not set: "
                + "NEXUS_NATIVE_HOST, NEXUS_NATIVE_USER, NEXUS_NATIVE_PASSWORD or NEXUS_NATIVE_PASSWORD_FILE.");
        Api.Answer query = api.get("TELLER01", "/api/v1/accounts/{accountNo}", "001400000001").expectError(503, "NATIVE_UNAVAILABLE");
        assertThat(query.response().getHeader("X-Nexus-Execution-Mode")).isEqualTo("NATIVE");
        api.get("TELLER01", "/api/v1/system/business-day").expectError(503, "NATIVE_UNAVAILABLE");
        api.post("ADMIN01", "/api/v1/sandbox/reset", request -> request.content("{\"seed\":\"core\"}")).expectError(404, "NOT_FOUND");
    }

    @Test
    void theSystemSaysThatTheNativeServiceIsMissing() {
        Api.Answer info = api.get("TELLER01", "/api/v1/system/info").expect(200);
        assertThat(info.text("/executionMode")).isEqualTo("NATIVE");
        assertThat(info.text("/native/state")).isEqualTo("NOT_CONFIGURED");
        assertThat(info.text("/database/product")).isEqualTo("Db2 for i");
        assertThat(info.body().at("/database/version").isNull()).isTrue();
    }
}
