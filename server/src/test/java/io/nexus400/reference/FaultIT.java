package io.nexus400.reference;

import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static io.nexus400.support.Bank.transferPayload;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.sandbox.FaultPoint;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Breaks the engine in the middle of a posting and looks for traces in the database. */
@SandboxTest
class FaultIT {

    @Autowired
    private Bank bank;
    @Autowired
    private SandboxControl sandbox;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    @ParameterizedTest
    @EnumSource(value = FaultPoint.class, names = {"AFTER_DEBIT", "BEFORE_COMMIT"})
    void anInterruptedTransferLeavesNothingButAnAuditRecord(FaultPoint point) {
        long journals = bank.count("journal");
        long lines = bank.count("journal_line");
        String key = Bank.newKey();
        Map<String, String> payload = transferPayload("001400000001", "001400000002", "500000.00");
        sandbox.arm(point, 1);

        CommandResult broken = bank.execute(TELLER, Operation.TRANSFER_INTERNAL, key, payload);

        assertThat(broken.status()).isEqualTo(CommandStatus.FAILED);
        assertRefused(broken, ErrorCode.FAULT_INJECTED);
        assertThat(bank.ledger("001400000001")).isEqualTo("12500000.00");
        assertThat(bank.ledger("001400000002")).isEqualTo("7800000.00");
        assertThat(bank.count("journal")).isEqualTo(journals);
        assertThat(bank.count("journal_line")).isEqualTo(lines);
        assertThat(bank.count("idempotency_record")).isZero();
        assertThat(jdbc.sql("select outcome from audit_log where request_key = ?").param(key).query(String.class).list())
                .containsExactly("FAILED");

        assertPosted(bank.execute(TELLER, Operation.TRANSFER_INTERNAL, key, payload));
        bank.assertReconciled();
    }
}
