package io.nexus400.reference.payment;

import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.params.provider.Arguments.arguments;

import io.nexus400.core.command.Channel;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.sandbox.FaultPoint;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Payments of a single customer: what they write, which check comes first and what a repetition does. */
@SandboxTest
class PaymentIT {

    private static final String PAYER = "001400000001";
    private static final String SMALL = "001400000005";
    private static final String DORMANT = "001400000006";
    private static final String DEBIT_RESTRICTED = "001400000007";
    private static final String DOLLARS = "001420000001";
    private static final String DEPOSIT = "001500000001";
    private static final String GIRO = "001410000001";
    private static final String UNKNOWN = "001400009999";
    private static final String GIRO_VA = "88001000000001";
    private static final String DORMANT_VA = "88001000000009";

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

    private static Map<String, String> atm(String accountNo, String amount) {
        return Map.of("accountNo", accountNo, "amount", amount, "terminalId", "SYN-ATM-01");
    }

    private static Map<String, String> virtualAccount(String vaNo, String from, String amount) {
        return Map.of("vaNo", vaNo, "fromAccountNo", from, "amount", amount);
    }

    private static Map<String, String> bill(String billerCode, String from, String amount) {
        return Map.of("billerCode", billerCode, "billReference", "INV-7", "fromAccountNo", from, "amount", amount);
    }

    private static Map<String, String> qris(String merchantId, String from, String amount) {
        return Map.of("merchantId", merchantId, "fromAccountNo", from, "amount", amount);
    }

    private List<String> lines(String reference) {
        return jdbc.sql("""
                        select l.dr_cr || ' ' || l.branch_code || ' ' || coalesce(l.account_no, l.gl_code) || ' ' || l.amount
                        from journal_line l join journal j on j.journal_no = l.journal_no
                        where j.reference = ? order by l.line_no
                        """).param(reference).query(String.class).list();
    }

    private String header(String reference) {
        return jdbc.sql("""
                        select txn_code || ' ' || origin_branch || ' ' || channel || ' ' || maker || ': ' || narrative from journal
                        where reference = ?
                        """).param(reference).query(String.class).single();
    }

    /** Limits in use on the channels of customers. The seeded transfers count for the counter only. */
    private long usedByCustomers() {
        return jdbc.sql("select count(*) from channel_usage where channel <> 'TELLER'").query(Long.class).single();
    }

    static Stream<Arguments> postings() {
        return Stream.of(
                arguments(Channel.ATM, Operation.ATM_WITHDRAWAL, atm("002400000001", "500000"),
                        "ATM 002 ATM SVCCHNL: SYN-ATM-01",
                        List.of("D 002 002400000001 500000.00", "C 000 1030 500000.00", "D 000 1900 500000.00", "C 002 1900 500000.00")),
                arguments(Channel.WEB, Operation.VA_PAYMENT, virtualAccount("88003000000001", "002400000001", "500000"),
                        "VAP 002 WEB SVCCHNL: Payment to 88003000000001",
                        List.of("D 002 002400000001 500000.00", "C 003 003410000001 500000.00", "C 002 1900 500000.00",
                                "D 003 1900 500000.00")),
                arguments(Channel.MOBILE, Operation.BILL_PAYMENT, bill("PWR01", PAYER, "350000"),
                        "BIL 001 MOBILE SVCCHNL: PWR01, INV-7",
                        List.of("D 001 001400000001 350000.00", "C 000 2400 350000.00", "D 001 001400000001 2500.00", "C 001 4010 2500.00",
                                "D 000 1900 350000.00", "C 001 1900 350000.00")),
                arguments(Channel.MOBILE, Operation.QRIS_PAYMENT, qris("QR0001", PAYER, "75000"),
                        "QRP 001 MOBILE SVCCHNL: QR0001, Kopi Braga (synthetic)",
                        List.of("D 001 001400000001 75000.00", "C 000 1140 75000.00", "D 000 1900 75000.00", "C 001 1900 75000.00")));
    }

    @ParameterizedTest
    @MethodSource("postings")
    void aPaymentNamesTheOtherSideAndStartsAtTheBranchOfThePayer(Channel channel, Operation operation, Map<String, String> payload,
            String header, List<String> lines) {
        CommandResult result = bank.executeOn(channel, operation, Bank.newKey(), payload);
        assertPosted(result);
        assertThat(header(result.reference())).isEqualTo(header);
        assertThat(lines(result.reference())).containsExactlyElementsOf(lines);
        bank.assertReconciled();
    }

    /** The interruption comes after the debit, so a trace of it would be missing money. */
    @ParameterizedTest
    @MethodSource("postings")
    void anInterruptedPaymentCanBeRepeatedAndPostsOnce(Channel channel, Operation operation, Map<String, String> payload,
            String header, List<String> lines) {
        String key = Bank.newKey();
        long journals = bank.count("journal");
        sandbox.arm(FaultPoint.AFTER_DEBIT, 1);
        assertRefused(bank.executeOn(channel, operation, key, payload), ErrorCode.FAULT_INJECTED);
        assertThat(bank.count("journal")).isEqualTo(journals);
        assertThat(usedByCustomers()).isZero();
        assertThat(bank.ledger(PAYER)).isEqualTo("12500000.00");
        assertThat(bank.ledger("002400000001")).isEqualTo("15000000.00");

        CommandResult posted = bank.executeOn(channel, operation, key, payload);
        CommandResult repeated = bank.executeOn(channel, operation, key, payload);
        assertPosted(posted);
        assertThat(repeated.replayed()).isTrue();
        assertThat(repeated.reference()).isEqualTo(posted.reference());
        assertThat(bank.count("journal")).isEqualTo(journals + 1);
        bank.assertReconciled();
    }

    static Stream<Arguments> refusals() {
        return Stream.of(
                arguments(Channel.ATM, Operation.ATM_WITHDRAWAL, atm(UNKNOWN, "0.50"), ErrorCode.ACCOUNT_NOT_FOUND, "accountNo"),
                arguments(Channel.ATM, Operation.ATM_WITHDRAWAL, atm(DEPOSIT, "0.50"), ErrorCode.PRODUCT_NOT_ELIGIBLE, "accountNo"),
                arguments(Channel.ATM, Operation.ATM_WITHDRAWAL, atm(DEBIT_RESTRICTED, "0.50"), ErrorCode.ACCOUNT_RESTRICTED, "accountNo"),
                arguments(Channel.ATM, Operation.ATM_WITHDRAWAL, atm(DORMANT, "0.50"), ErrorCode.ACCOUNT_DORMANT, "accountNo"),
                arguments(Channel.ATM, Operation.ATM_WITHDRAWAL, atm(DOLLARS, "10.005"), ErrorCode.CURRENCY_MISMATCH, "accountNo"),
                arguments(Channel.ATM, Operation.ATM_WITHDRAWAL, atm(SMALL, "2500000.50"), ErrorCode.AMOUNT_SCALE, "amount"),
                arguments(Channel.ATM, Operation.ATM_WITHDRAWAL, atm(SMALL, "2500001"), ErrorCode.LIMIT_TXN_EXCEEDED, "amount"),
                arguments(Channel.ATM, Operation.ATM_WITHDRAWAL, atm(SMALL, "1000001"), ErrorCode.INSUFFICIENT_FUNDS, "amount"),

                arguments(Channel.WEB, Operation.VA_PAYMENT, virtualAccount("88009999999999", UNKNOWN, "1"),
                        ErrorCode.VA_NOT_FOUND, "vaNo"),
                arguments(Channel.WEB, Operation.VA_PAYMENT, virtualAccount(GIRO_VA, UNKNOWN, "0.50"), ErrorCode.ACCOUNT_NOT_FOUND,
                        "fromAccountNo"),
                arguments(Channel.WEB, Operation.VA_PAYMENT, virtualAccount(DORMANT_VA, DORMANT, "1"), ErrorCode.SAME_ACCOUNT, "vaNo"),
                arguments(Channel.WEB, Operation.VA_PAYMENT, virtualAccount(DORMANT_VA, DEBIT_RESTRICTED, "1"),
                        ErrorCode.ACCOUNT_RESTRICTED,
                        "fromAccountNo"),
                arguments(Channel.WEB, Operation.VA_PAYMENT, virtualAccount(DORMANT_VA, DOLLARS, "10.005"),
                        ErrorCode.ACCOUNT_DORMANT, "vaNo"),
                arguments(Channel.WEB, Operation.VA_PAYMENT, virtualAccount(GIRO_VA, DOLLARS, "10.005"), ErrorCode.CURRENCY_MISMATCH, null),
                arguments(Channel.WEB, Operation.VA_PAYMENT, virtualAccount(GIRO_VA, SMALL, "250000000.50"),
                        ErrorCode.AMOUNT_SCALE, "amount"),
                arguments(Channel.WEB, Operation.VA_PAYMENT, virtualAccount(GIRO_VA, SMALL, "250000001"), ErrorCode.LIMIT_TXN_EXCEEDED,
                        "amount"),
                arguments(Channel.WEB, Operation.VA_PAYMENT, virtualAccount(GIRO_VA, SMALL, "1000001"),
                        ErrorCode.INSUFFICIENT_FUNDS, "amount"),

                arguments(Channel.WEB, Operation.BILL_PAYMENT, bill("GAS99", UNKNOWN, "0.50"), ErrorCode.BILLER_NOT_FOUND, "billerCode"),
                arguments(Channel.WEB, Operation.BILL_PAYMENT, bill("PWR01", UNKNOWN, "0.50"),
                        ErrorCode.ACCOUNT_NOT_FOUND, "fromAccountNo"),
                arguments(Channel.WEB, Operation.BILL_PAYMENT, bill("PWR01", DORMANT, "0.50"), ErrorCode.ACCOUNT_DORMANT, "fromAccountNo"),
                arguments(Channel.WEB, Operation.BILL_PAYMENT, bill("PWR01", DOLLARS, "10.005"),
                        ErrorCode.CURRENCY_MISMATCH, "fromAccountNo"),
                arguments(Channel.WEB, Operation.BILL_PAYMENT, bill("PWR01", SMALL, "250000000.50"), ErrorCode.AMOUNT_SCALE, "amount"),
                arguments(Channel.WEB, Operation.BILL_PAYMENT, bill("PWR01", SMALL, "250000001"), ErrorCode.LIMIT_TXN_EXCEEDED, "amount"),
                arguments(Channel.WEB, Operation.BILL_PAYMENT, bill("PWR01", SMALL, "997501"), ErrorCode.INSUFFICIENT_FUNDS, "amount"),

                arguments(Channel.WEB, Operation.QRIS_PAYMENT, qris("QR9999", UNKNOWN, "0.50"), ErrorCode.MERCHANT_NOT_FOUND, "merchantId"),
                arguments(Channel.WEB, Operation.QRIS_PAYMENT, qris("QR0001", UNKNOWN, "0.50"),
                        ErrorCode.ACCOUNT_NOT_FOUND, "fromAccountNo"),
                arguments(Channel.WEB, Operation.QRIS_PAYMENT, qris("QR0001", DEBIT_RESTRICTED, "0.50"), ErrorCode.ACCOUNT_RESTRICTED,
                        "fromAccountNo"),
                arguments(Channel.WEB, Operation.QRIS_PAYMENT, qris("QR0001", DOLLARS, "10.005"),
                        ErrorCode.CURRENCY_MISMATCH, "fromAccountNo"),
                arguments(Channel.WEB, Operation.QRIS_PAYMENT, qris("QR0001", SMALL, "10000000.50"), ErrorCode.AMOUNT_SCALE, "amount"),
                arguments(Channel.WEB, Operation.QRIS_PAYMENT, qris("QR0001", SMALL, "250000001"), ErrorCode.RAIL_AMOUNT_RANGE, "amount"),
                arguments(Channel.WEB, Operation.QRIS_PAYMENT, qris("QR0001", SMALL, "1000001"), ErrorCode.INSUFFICIENT_FUNDS, "amount"));
    }

    /** Each payload breaks the expected rule and at least one later rule, or is the last rule itself. */
    @ParameterizedTest
    @MethodSource("refusals")
    void theFirstBrokenRuleIsReported(Channel channel, Operation operation, Map<String, String> payload, ErrorCode expected, String field) {
        jdbc.sql("insert into virtual_account (va_no, name, account_no) values (?, 'Synthetic', ?)").params(DORMANT_VA, DORMANT).update();
        CommandResult refused = bank.executeOn(channel, operation, Bank.newKey(), payload);
        assertRefused(refused, expected);
        assertThat(refused.status()).isEqualTo(CommandStatus.REJECTED);
        assertThat(refused.error().field()).isEqualTo(field);
        assertThat(usedByCustomers()).isZero();
    }

    @Test
    void theDailyLimitIsSharedByAllPaymentsOfAChannelAndComesBeforeFunds() {
        jdbc.sql("insert into channel_usage (account_no, channel, business_date, amount) values (?, 'MOBILE', '2026-01-30', 199900000)")
                .param(SMALL).update();
        assertPosted(bank.executeOn(Channel.MOBILE, Operation.BILL_PAYMENT, Bank.newKey(), bill("PWR01", SMALL, "60000")));
        assertPosted(bank.executeOn(Channel.MOBILE, Operation.QRIS_PAYMENT, Bank.newKey(), qris("QR0001", SMALL, "30000")));
        assertRefused(bank.executeOn(Channel.MOBILE, Operation.QRIS_PAYMENT, Bank.newKey(), qris("QR0001", SMALL, "2000000")),
                ErrorCode.LIMIT_DAILY_EXCEEDED);
        assertRefused(bank.executeOn(Channel.MOBILE, Operation.VA_PAYMENT, Bank.newKey(), virtualAccount(GIRO_VA, SMALL, "10001")),
                ErrorCode.LIMIT_DAILY_EXCEEDED);
        assertPosted(bank.executeOn(Channel.MOBILE, Operation.VA_PAYMENT, Bank.newKey(), virtualAccount(GIRO_VA, SMALL, "10000")));
        assertThat(bank.ledger(SMALL)).isEqualTo("897500.00");
    }

    /** The fee of a bill does not count for the authority. */
    @ParameterizedTest
    @CsvSource({"BILL_PAYMENT, 50000000, POSTED", "BILL_PAYMENT, 50000001, PENDING_APPROVAL", "VA_PAYMENT, 50000000, POSTED",
            "VA_PAYMENT, 50000001, PENDING_APPROVAL"})
    void aTellerPaysUpToTheAuthorityAlone(Operation operation, String amount, CommandStatus expected) {
        String payer = "003410000001";
        Map<String, String> payload = operation == Operation.BILL_PAYMENT ? bill("PWR01", payer, amount)
                : virtualAccount(GIRO_VA, payer, amount);
        CommandResult result = bank.execute("TELLER31", operation, payload);
        assertThat(result.status()).as("%s", result).isEqualTo(expected);
        if (expected == CommandStatus.PENDING_APPROVAL) {
            CommandResult approved = bank.approve("BACKOFC01", result);
            assertPosted(approved);
            assertThat(header(approved.reference())).contains(" 003 TELLER TELLER31: ");
        }
        bank.assertReconciled();
    }

    @Test
    void aBankWidePayerStartsAtTheBranchOfTheDebitedAccount() {
        assertThat(header(bank.execute("BACKOFC01", Operation.BILL_PAYMENT, bill("WTR01", "002400000001", "10000")).reference()))
                .isEqualTo("BIL 002 TELLER BACKOFC01: WTR01, INV-7");
        assertThat(header(bank.execute("BACKOFC01", Operation.VA_PAYMENT, virtualAccount(GIRO_VA, "003400000001", "10000")).reference()))
                .startsWith("VAP 003 TELLER BACKOFC01: ");
        assertThat(header(bank.execute("TELLER01", Operation.VA_PAYMENT, virtualAccount("88003000000001", GIRO, "10000")).reference()))
                .startsWith("VAP 001 TELLER TELLER01: ");
    }

    @Test
    void theLongestBillReferenceStillFitsTheJournal() {
        CommandResult result = bank.execute("TELLER01", Operation.BILL_PAYMENT, Map.of("billerCode", "PWR01",
                "billReference", "7".repeat(140), "fromAccountNo", PAYER, "amount", "10000"));
        assertPosted(result);
        assertThat(header(result.reference())).endsWith(": PWR01, " + "7".repeat(133));
    }
}
