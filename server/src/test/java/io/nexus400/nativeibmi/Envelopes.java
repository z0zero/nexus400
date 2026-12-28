package io.nexus400.nativeibmi;

import io.nexus400.core.catalog.CatalogLoader;
import io.nexus400.core.command.Channel;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.Operation;
import io.nexus400.core.command.UserContext;
import java.util.Map;
import tools.jackson.databind.json.JsonMapper;

/** Requests and answers for tests. The answers are written by hand from the schema of the contract, not captured on an IBM i. */
final class Envelopes {

    static final String KEY = "teller-0001-key";

    private static final JsonMapper MAPPER = new JsonMapper();

    private Envelopes() {
    }

    static CommandRequest transfer() {
        return request(Operation.TRANSFER_INTERNAL);
    }

    static CommandRequest request(Operation operation) {
        return new CommandRequest(operation, Channel.TELLER, teller(), KEY,
                MAPPER.valueToTree(Map.of("amount", "500000.00")), "corr-1");
    }

    static UserContext teller() {
        return new UserContext("TELLER01", "Teller", CatalogLoader.load().role("TELLER"), "001");
    }

    static String posted() {
        return """
                {"status":"POSTED","operation":"TRANSFER_INTERNAL","requestKey":"teller-0001-key","reference":"NX1000042",
                 "approvalId":null,"businessDate":"2026-01-30","executionMode":"NATIVE","replayed":false,"correlationId":"corr-1",
                 "attempts":2,"error":null,"result":{"riskFlags":["LARGE_VALUE"]}}""";
    }

    static String pending() {
        return """
                {"status":"PENDING_APPROVAL","operation":"TRANSFER_INTERNAL","requestKey":"teller-0001-key","reference":null,
                 "approvalId":"AP7","businessDate":"2026-01-30","executionMode":"NATIVE","replayed":false,"correlationId":"corr-1",
                 "attempts":1,"error":null,"result":null}""";
    }

    static String refused(Operation operation, String status, String code, String symbol) {
        return """
                {"status":"%s","operation":"%s","requestKey":"teller-0001-key","reference":null,"approvalId":null,
                 "businessDate":"2026-01-30","executionMode":"NATIVE","replayed":false,"correlationId":"corr-1","attempts":1,
                 "error":{"code":"%s","symbol":"%s","message":"text","field":"amount","detail":null},"result":null}"""
                .formatted(status, operation, code, symbol);
    }
}
