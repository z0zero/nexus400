package io.nexus400.api.parameter;

import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.Operation;
import io.nexus400.core.contract.ContractFiles;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.Items;
import io.nexus400.support.SandboxTest;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

@SandboxTest
class ParameterApiIT {

    private static final String SET = "/api/v1/params/{set}";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    @ParameterizedTest
    @ValueSource(strings = {"branches", "currencies", "products", "calendar", "roles", "operations", "errors", "txn-codes"})
    void aCatalogueSetIsItsDocumentWithItsName(String set) {
        ObjectNode body = (ObjectNode) api.get(TELLER, SET, set).expect(200).body();
        assertThat(body.remove("set").stringValue()).isEqualTo(set);
        assertThat(body).isEqualTo(ContractFiles.read("catalog/" + set + ".json", JsonNode.class));
    }

    @Test
    void limitsLeaveOutTheFees() {
        ObjectNode document = ContractFiles.read("catalog/limits.json", ObjectNode.class);
        document.remove("fees");
        assertThat(api.get(TELLER, SET, "limits").expect(200).body()).isEqualTo(document.put("set", "limits"));
    }

    @Test
    void feesAreASetOfTheirOwn() {
        assertThat(Items.of(api.get(TELLER, SET, "fees").expect(200), "fees", "code")).isNotEmpty().doesNotContainNull();
    }

    @Test
    void parametersShowTheValueInForceAndWhoChangedIt() {
        Api.Answer before = api.get(TELLER, SET, "parameters").expect(200);
        assertThat(Items.of(before, "parameters", "key")).isSorted().contains("risk.velocity.count");
        assertThat(velocity(before).required("value").stringValue()).isEqualTo("10");
        assertThat(velocity(before).required("updatedBy").isNull()).isTrue();

        assertCompleted(bank.approve("ADMIN02", bank.execute("ADMIN01", Operation.PARAMETER_UPDATE,
                Map.of("key", "risk.velocity.count", "value", "5", "reason", "Policy review"))));
        JsonNode changed = velocity(api.get(TELLER, SET, "parameters").expect(200));
        assertThat(changed.required("value").stringValue()).isEqualTo("5");
        assertThat(changed.required("updatedBy").stringValue()).isEqualTo("ADMIN01");
        assertThat(changed.required("updatedAt").stringValue()).endsWith("+07:00");
    }

    private static JsonNode velocity(Api.Answer answer) {
        return answer.body().required("parameters").valueStream()
                .filter(parameter -> parameter.required("key").stringValue().equals("risk.velocity.count")).findFirst().orElseThrow();
    }

    @Test
    void anUnknownSetIsRefused() {
        assertThat(api.get(TELLER, SET, "gl-accounts").expectError(400, "VALIDATION_FAILED").text("/error/field")).isEqualTo("set");
    }
}
