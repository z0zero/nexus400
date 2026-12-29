package io.nexus400.reference.sandbox;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;

import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.Database;
import io.nexus400.support.SandboxTest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;

/** What a server does with a database that already holds the synthetic bank. */
@SandboxTest
class SandboxStartIT {

    @Autowired
    private Bank bank;
    @Autowired
    private Api api;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private PasswordEncoder passwords;
    @Autowired
    private ReferenceSandbox sandbox;
    @Autowired
    private Database database;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    /** The configured password is the only one that opens a sandbox, also after it was changed. */
    @Test
    void theNextStartAppliesTheConfiguredPasswordAndKeepsTheData() {
        bank.transfer("001400000001", "001400000002", "500000.00");
        jdbc.sql("update app_user set password_hash = ?").param(passwords.encode("the former password")).update();
        api.login(Bank.TELLER, Api.PASSWORD).expectError(401, "UNAUTHENTICATED");

        sandbox.open();

        api.login(Bank.TELLER, Api.PASSWORD).expect(200);
        api.login(Bank.TELLER, "the former password").expectError(401, "UNAUTHENTICATED");
        assertThat(bank.ledger("001400000001")).isEqualTo("12000000.00");
    }

    /** Its staff share a published password. */
    @Test
    void aServerWithoutTheSandboxDoesNotOpenTheSyntheticBank() {
        SyntheticBankGuard guard = new SyntheticBankGuard(jdbc);
        assertThatIllegalStateException().isThrownBy(guard::afterPropertiesSet).withMessageContaining("synthetic bank");
    }

    /** A restore does not bring the mark along. Without it every reset would fail later. */
    @Test
    void aSandboxWithoutTheMarkIsRefusedAtOnce() {
        database.withoutMark(() ->
                assertThatIllegalStateException().isThrownBy(sandbox::open).withMessageContaining("not marked as a sandbox"));
    }
}
