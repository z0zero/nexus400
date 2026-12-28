package io.nexus400.api;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.matchesPattern;

import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.MockMvc;

@SandboxTest
class ObservabilityIT {

    @Autowired
    private MockMvc mvc;
    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    @Test
    void healthCoversEngineAndDatabase() throws Exception {
        mvc.perform(get("/actuator/health")).andExpect(status().isOk())
                .andExpect(jsonPath("$.components.engine.status").value("UP"))
                .andExpect(jsonPath("$.components.db.status").value("UP"));
        mvc.perform(get("/actuator/health/liveness")).andExpect(status().isOk());
        mvc.perform(get("/actuator/health/readiness")).andExpect(status().isOk())
                .andExpect(jsonPath("$.components.engine.status").value("UP"));
    }

    @Test
    void commandsAreCountedByOperationAndStatus() throws Exception {
        bank.reset();
        String key = Bank.newKey();
        for (int attempt = 0; attempt < 2; attempt++) {
            api.command(Bank.TELLER, "transfer-internal", key, Bank.transferPayload("001400000001", "001400000002", "1.00")).expect(200);
        }
        mvc.perform(get("/actuator/prometheus")).andExpect(status().isOk())
                .andExpect(content().string(containsString("nexus_command_retries_total")))
                .andExpect(content().string(matchesPattern(Pattern.compile(
                        ".*nexus_commands_seconds_count\\{[^}]*operation=\"TRANSFER_INTERNAL\",status=\"POSTED\"} [1-9].*", Pattern.DOTALL))))
                .andExpect(content().string(matchesPattern(Pattern.compile(
                        ".*nexus_command_replays_total\\{[^}]*operation=\"TRANSFER_INTERNAL\"[^}]*} [1-9].*", Pattern.DOTALL))));
    }

    @Test
    void otherActuatorEndpointsStayClosed() throws Exception {
        mvc.perform(get("/actuator/env")).andExpect(status().isUnauthorized());
        mvc.perform(get("/index.html")).andExpect(status().isUnauthorized());
    }
}
