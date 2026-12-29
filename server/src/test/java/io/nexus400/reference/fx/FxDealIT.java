package io.nexus400.reference.fx;

import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.sandbox.SeedOverrides;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Rates of 2026-01-30: USD 16650 / 16850, SGD 12950 / 13150, EUR 19450 / 19800 (the bank buys / sells). */
@SandboxTest
class FxDealIT {

    private static final String RUPIAH = "001400000001";
    private static final String DOLLARS = "001420000001";
    private static final String SINGAPORE_DOLLARS = "001420000002";
    private static final String EUROS = "001420000003";

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private SandboxControl sandbox;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private CommandResult deal(String user, String from, String to, String foreignAmount) {
        return bank.execute(user, Operation.FX_DEAL, Map.of("fromAccountNo", from, "toAccountNo", to, "foreignAmount", foreignAmount));
    }

    private List<String> lines(CommandResult result) {
        return jdbc.sql("""
                        select branch_code || ' ' || gl_code || ' ' || currency || ' ' || dr_cr || ' ' || amount
                        from v_journal_line where reference = ? order by line_no
                        """).param(result.reference()).query(String.class).list();
    }

    @Test
    void theBankBuysForeignCurrencyAtItsBuyRate() {
        CommandResult result = deal(TELLER, DOLLARS, RUPIAH, "100.00");
        assertPosted(result);
        assertThat(result.result().required("rate").stringValue()).isEqualTo("16650.000000");
        assertThat(result.result().required("idrAmount").stringValue()).isEqualTo("1665000.00");
        assertThat(lines(result)).containsExactly("001 2010 USD D 100.00", "000 1300 USD C 100.00", "000 1310 IDR D 1665000.00",
                "001 2010 IDR C 1665000.00", "000 1900 IDR C 1665000.00", "000 1900 USD D 100.00", "001 1900 IDR D 1665000.00",
                "001 1900 USD C 100.00");
        assertThat(bank.ledger(DOLLARS)).isEqualTo("900.00");
        assertThat(bank.ledger(RUPIAH)).isEqualTo("14165000.00");
        assertThat(jdbc.sql("select origin_branch from v_journal where reference = ?").param(result.reference()).query(String.class).single())
                .isEqualTo("001");
        bank.assertReconciled();
    }

    @Test
    void theBankSellsForeignCurrencyAtItsSellRate() {
        CommandResult result = deal(TELLER, RUPIAH, "002420000001", "12.34");
        assertPosted(result);
        assertThat(result.result().required("rate").stringValue()).isEqualTo("16850.000000");
        assertThat(result.result().required("idrAmount").stringValue()).isEqualTo("207929.00");
        assertThat(lines(result)).startsWith("001 2010 IDR D 207929.00", "000 1310 IDR C 207929.00", "000 1300 USD D 12.34",
                "002 2010 USD C 12.34");
        assertThat(bank.ledger("002420000001")).isEqualTo("5012.34");
        bank.assertReconciled();
    }

    @Test
    void halfARupiahIsRoundedUp() {
        assertThat(deal(TELLER, EUROS, RUPIAH, "100.45").result().required("idrAmount").stringValue()).isEqualTo("1953753.00");
    }

    /** Every row fails its check and at least one later one. */
    @ParameterizedTest
    @CsvSource({
        "999400000001, 999400000001, 1, ACCOUNT_NOT_FOUND, fromAccountNo",
        "001400000007, 999400000001, 1, ACCOUNT_NOT_FOUND, toAccountNo",
        "001400000007, 001400000007, 1, SAME_ACCOUNT, toAccountNo",
        "001400000007, 001400000006, 1, ACCOUNT_RESTRICTED, fromAccountNo",
        "001400000006, 001500000001, 1, ACCOUNT_DORMANT, fromAccountNo",
        "001400000001, 001400000006, 1.001, ACCOUNT_DORMANT, toAccountNo",
        "001400000001, 001400000002, 1.001, FX_PAIR_UNSUPPORTED, toAccountNo",
        "001420000001, 001420000002, 9999999.001, FX_PAIR_UNSUPPORTED, toAccountNo",
        "001420000001, 001400000001, 1000.001, AMOUNT_SCALE, foreignAmount",
        "001420000001, 001400000001, 1000.01, INSUFFICIENT_FUNDS, foreignAmount",
        "001400000005, 001420000001, 59.35, INSUFFICIENT_FUNDS, foreignAmount"
    })
    void checksRunInTheOrderOfTheContract(String from, String to, String amount, ErrorCode code, String field) {
        CommandResult refused = deal(TELLER, from, to, amount);
        assertRefused(refused, code);
        assertThat(refused.error().field()).isEqualTo(field);
        assertThat(refused.status()).isEqualTo(CommandStatus.REJECTED);
    }

    /** 59.34 * 16850 = 999879, which 1000000 covers, while 59.35 * 16850 = 1000047.5 is too much. */
    @Test
    void theRupiahSideIsWhatABuyerHasToHave() {
        assertPosted(deal(TELLER, "001400000005", DOLLARS, "59.34"));
        assertThat(bank.ledger("001400000005")).isEqualTo("121.00");
    }

    @Test
    void aRateIsUsedForThreeDaysAndMissingBeforeFundsAre() {
        sandbox.reset(new SeedOverrides(LocalDate.of(2026, 2, 2)));
        assertPosted(deal(TELLER, DOLLARS, RUPIAH, "1.00"));
        sandbox.reset(new SeedOverrides(LocalDate.of(2026, 2, 3)));
        assertRefused(deal(TELLER, DOLLARS, RUPIAH, "5000.00"), ErrorCode.FX_RATE_UNAVAILABLE);
    }

    /** 2967 * 16850 = 49993950 and 2968 * 16850 = 50010800 lie on both sides of the 50000000 a teller may post. */
    @Test
    void authorityIsMeasuredInRupiah() {
        assertPosted(deal("TELLER31", "003410000001", "002420000001", "2967.00"));
        CommandResult request = deal("TELLER31", "003410000001", "002420000001", "2968.00");
        assertThat(jdbc.sql("select amount || ' ' || currency || ' ' || origin_branch from v_approval where approval_id = ?")
                .param(request.approvalId()).query(String.class).single()).isEqualTo("50010800.00 IDR 003");
        CommandResult approved = bank.approve("HEADTLR31", request);
        assertPosted(approved);
        assertThat(approved.result().required("idrAmount").stringValue()).isEqualTo("50010800.00");
        assertThat(bank.ledger("002420000001")).isEqualTo("10935.00");
    }

    @Test
    void simultaneousDealsCannotSellMoreThanTheBalance() throws Exception {
        List<CommandResult> results = Together.run(24, number -> deal(TELLER, DOLLARS,
                number % 2 == 0 ? RUPIAH : "001400000002", "100.00"));
        assertThat(results.stream().filter(result -> result.status() == CommandStatus.POSTED)).hasSize(10);
        assertThat(results.stream().filter(result -> result.error() != null)).hasSize(14)
                .allSatisfy(result -> assertThat(result.error().code()).isEqualTo(ErrorCode.INSUFFICIENT_FUNDS));
        assertThat(bank.ledger(DOLLARS)).isEqualTo("0.00");
        bank.assertReconciled();
    }

    /** Opposite deals between the same two accounts would deadlock if the accounts were not locked in ascending order. */
    @Test
    void oppositeDealsKeepTheBooksInOrder() throws Exception {
        List<CommandResult> results = Together.run(16, number -> number % 2 == 0
                ? deal(TELLER, SINGAPORE_DOLLARS, RUPIAH, "10.00")
                : deal(TELLER, RUPIAH, SINGAPORE_DOLLARS, "10.00"));
        assertThat(results).allSatisfy(Bank::assertPosted).allSatisfy(result -> assertThat(result.attempts()).isEqualTo(1));
        assertThat(bank.ledger(SINGAPORE_DOLLARS)).isEqualTo("500.00");
        assertThat(bank.ledger(RUPIAH)).isEqualTo("12484000.00");
        bank.assertReconciled();
    }
}
