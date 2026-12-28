package io.nexus400.api.parameter;

import io.nexus400.core.contract.ContractFiles;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Component;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/** The reference data that changes only with a release, exactly as the contract publishes it. */
@Component
class CatalogueSets {

    private static final List<String> FILES =
            List.of("branches", "currencies", "products", "limits", "calendar", "roles", "operations", "errors", "txn-codes");
    private static final String FEES = "fees";

    private final Map<String, ObjectNode> sets = new HashMap<>();

    CatalogueSets() {
        FILES.forEach(name -> sets.put(name, named(name).setAll(ContractFiles.read("catalog/" + name + ".json", ObjectNode.class))));
        sets.put(FEES, named(FEES).set(FEES, sets.get("limits").required(FEES)));
    }

    Optional<ObjectNode> find(String name) {
        return Optional.ofNullable(sets.get(name));
    }

    private static ObjectNode named(String name) {
        return JsonNodeFactory.instance.objectNode().put("set", name);
    }
}
