package io.nexus400.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.Channel;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.core.command.UserContext;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.identity.StaffDirectory;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.Database;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.jdbc.autoconfigure.JdbcConnectionDetails;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import tools.jackson.databind.json.JsonMapper;

/** The default configuration on an empty database: no demo users, no demo data and no way to erase a ledger. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({SandboxOffIT.EmptyDatabase.class, Api.class})
class SandboxOffIT {

    @TestConfiguration(proxyBeanMethods = false)
    static class EmptyDatabase {

        @Bean
        Database database() {
            return new Database();
        }

        @Bean
        JdbcConnectionDetails login(Database database) {
            return database.login();
        }
    }

    @Autowired
    private ApplicationContext context;
    @Autowired
    private StaffDirectory staff;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private Database database;
    @Autowired
    private Api api;
    @Autowired
    private BankingEngine engine;
    @Autowired
    private Catalog catalog;
    @Autowired
    private JsonMapper mapper;
    @Autowired
    private PasswordEncoder passwords;

    @Test
    void aBatchCannotBeToldToFail() {
        UserContext operator = new UserContext("OPER01", "Operator", catalog.role("OPERATOR"), "000");
        CommandResult refused = engine.execute(new CommandRequest(Operation.BATCH_RUN, Channel.TELLER, operator, Bank.newKey(),
                mapper.valueToTree(Map.of("kind", "EOD", "businessDate", "2026-01-30", "failAtStep", "CLOSE_DAY")), "test"));
        Bank.assertRefused(refused, ErrorCode.VALIDATION_FAILED);
        assertThat(refused.error().field()).isEqualTo("failAtStep");
    }

    /** Even with the permission, and even with a body that would be refused. */
    @Test
    void theSandboxPathsAreUnknown() {
        JdbcClient owner = JdbcClient.create(database.owner());
        owner.sql("insert into branch (code, name, city, kind) values ('000', 'Head office', 'Jakarta', 'HEAD_OFFICE')").update();
        owner.sql("insert into app_user (user_id, name, role_code, branch_code, password_hash) values ('ROOT01', 'Root', 'ADMIN', '000', ?)")
                .param(passwords.encode(Api.PASSWORD)).update();
        api.post("ROOT01", "/api/v1/sandbox/reset", request -> request.content("{")).expectError(404, "NOT_FOUND");
        api.post("ROOT01", "/api/v1/sandbox/faults", request -> request.content("{}")).expectError(404, "NOT_FOUND");
        api.get("ROOT01", "/api/v1/sandbox/state").expectError(404, "NOT_FOUND");
    }

    /** Only the reset of a sandbox needs the server to fill these tables. */
    @ParameterizedTest
    @ValueSource(strings = {
        "insert into branch (code, name, city, kind) values ('001', 'Branch', 'Bandung', 'BRANCH')",
        "insert into app_user (user_id, name, role_code, branch_code, password_hash) values ('ROOT02', 'Root', 'ADMIN', '000', '!')",
        "insert into parameter (parameter_key) values ('limit')",
        "insert into business_day (business_date) values ('2026-01-30')",
        "insert into journal (journal_no, posted_at) values (1, '2020-01-01')",
        "update app_user set password_hash = '!'"
    })
    void catalogueAndStaffOfARealBankComeFromItsOwner(String statement) {
        assertThatThrownBy(() -> jdbc.sql(statement).update()).hasStackTraceContaining("permission denied for table");
    }

    @Test
    void nothingOfTheSandboxExists() {
        assertThat(context.getBeanNamesForType(SandboxControl.class)).isEmpty();
        assertThat(staff.find("TELLER01")).isEmpty();
        api.login("TELLER01", Api.PASSWORD).expectError(401, "UNAUTHENTICATED");
        assertThat(jdbc.sql("select routine_name from information_schema.routines where routine_schema = 'nexus'").query(String.class).list())
                .isNotEmpty().doesNotContain("sandbox_truncate");
        assertThat(List.of("journal", "account", "customer")).allSatisfy(table ->
                assertThat(jdbc.sql("select count(*) from " + table).query(Long.class).single()).isZero());
    }
}
