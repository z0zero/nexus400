package io.nexus400.api;

import static io.nexus400.support.Bank.HEAD_TELLER;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.Items;
import io.nexus400.support.SandboxTest;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;

/** What the page of an outgoing transfer tells about its order. */
@SandboxTest
class JournalTimelineIT {

    private static final String SILENT = "7000000888";
    private static final String GOOD = "7000000001";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private CommandResult send(String destination, String amount) {
        return bank.execute(TELLER, Operation.EXTERNAL_TRANSFER, Map.of("rail", "SKNBI", "fromAccountNo", "003410000001",
                "toBank", "SYNBANK", "toAccountNo", destination, "beneficiaryName", "Synthetic Payee", "amount", amount));
    }

    private List<String> events(CommandResult posted) {
        return Items.rows(api.get(TELLER, "/api/v1/journals/{reference}", posted.reference()).expect(200).body().required("events"),
                "type", "user");
    }

    @ParameterizedTest
    @CsvSource({"SETTLED, ORDER_SETTLED BACKOFC02", "REJECTED, ORDER_REJECTED BACKOFC02"})
    void aResolvedOrderKeepsItsDoubtAndNamesWhoApprovedTheEnd(String outcome, String end) {
        CommandResult sent = send(SILENT, "700000");
        assertThat(events(sent)).containsExactly("POSTED TELLER01", "ORDER_SENT ", "ORDER_IN_DOUBT ");

        assertPosted(bank.approve("BACKOFC02", bank.execute("BACKOFC01", Operation.ORDER_RESOLVE,
                Map.of("orderId", sent.result().required("orderId").stringValue(), "outcome", outcome))));
        assertThat(events(sent)).startsWith("POSTED TELLER01", "ORDER_SENT ", "ORDER_IN_DOUBT ").endsWith(end)
                .hasSize(outcome.equals("REJECTED") ? 5 : 4);
    }

    /** The settlement carries the checker of the transfer, who had no part in the answer of the rail. */
    @Test
    void nobodyIsNamedForTheAnswerOfTheRail() {
        CommandResult sent = bank.approve(HEAD_TELLER, send(GOOD, "60000000"));
        assertPosted(sent);
        assertThat(events(sent)).containsExactly("REQUESTED TELLER01", "APPROVED HEADTLR01", "POSTED TELLER01", "ORDER_SENT ",
                "ORDER_SETTLED ");
    }
}
