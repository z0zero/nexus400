package io.nexus400.nativeibmi;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import java.util.Arrays;
import java.util.List;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

/** Native mode without an IBM i. It starts without PostgreSQL, says what is missing and never answers with another engine. */
@SpringBootTest(properties = "nexus.engine=native")
@AutoConfigureMockMvc
@ActiveProfiles("sandbox")
@Import(Api.class)
class NativeModeIT {

    @Autowired
    private ApplicationContext context;
    @Autowired
    private MockMvc mvc;
    @Autowired
    private Api api;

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
    void healthIsDownAndTheProcessStaysAlive() throws Exception {
        mvc.perform(get("/actuator/health")).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.components.engine.status").value("DOWN"));
        mvc.perform(get("/actuator/health/readiness")).andExpect(status().isServiceUnavailable());
        mvc.perform(get("/actuator/health/liveness")).andExpect(status().isOk());
    }

    @Test
    void commandsAndQueriesFailVisibly() {
        Api.Answer refused = api.command("TELLER01", "transfer-internal", Bank.newKey(),
                Bank.transferPayload("001400000001", "001400000002", "500000.00")).expectError(503, "NATIVE_UNAVAILABLE");
        assertThat(refused.text("/status")).isEqualTo("FAILED");
        assertThat(refused.text("/executionMode")).isEqualTo("NATIVE");
        api.get("TELLER01", "/api/v1/accounts/{accountNo}", "001400000001").expectError(503, "NATIVE_UNAVAILABLE");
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
