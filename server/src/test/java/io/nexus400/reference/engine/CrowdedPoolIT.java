package io.nexus400.reference.engine;

import static org.assertj.core.api.Assertions.assertThat;

import com.zaxxer.hikari.HikariDataSource;
import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.Channel;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.identity.StaffDirectory;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.json.JsonMapper;

/** A command that never got a connection has done nothing, and the caller learns that it may simply be repeated. */
@SandboxTest
class CrowdedPoolIT {

    @Autowired
    private Bank bank;
    @Autowired
    private BankingEngine engine;
    @Autowired
    private StaffDirectory staff;
    @Autowired
    private JsonMapper mapper;
    @Autowired
    private HikariDataSource pool;

    private final List<Connection> taken = new ArrayList<>();

    @BeforeEach
    void reset() {
        bank.reset();
    }

    @AfterEach
    void giveBack() throws SQLException {
        for (Connection connection : taken) {
            connection.close();
        }
        taken.clear();
    }

    @Test
    void theCallerIsToldToTryAgain() throws SQLException {
        CommandRequest transfer = new CommandRequest(Operation.TRANSFER_INTERNAL, Channel.TELLER,
                staff.find(Bank.TELLER).orElseThrow().user(), Bank.newKey(),
                mapper.valueToTree(Bank.transferPayload("001400000001", "001400000002", "500000.00")), "test");
        while (taken.size() < pool.getMaximumPoolSize()) {
            taken.add(pool.getConnection());
        }
        CommandResult refused = engine.execute(transfer);
        Bank.assertRefused(refused, ErrorCode.CONCURRENCY_EXHAUSTED);
        assertThat(refused.status()).isEqualTo(CommandStatus.FAILED);

        giveBack();
        Bank.assertPosted(engine.execute(transfer));
        assertThat(bank.ledger("001400000001")).isEqualTo("12000000.00");
    }
}
