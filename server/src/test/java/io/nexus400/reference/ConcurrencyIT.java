package io.nexus400.reference;

import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.transferPayload;
import static java.util.stream.Collectors.counting;
import static java.util.stream.Collectors.groupingBy;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Random;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

@SandboxTest
class ConcurrencyIT {

    private static final String SARI = "001400000005";

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    @Test
    void aHundredWithdrawalsCannotDrawMoreThanTheBalance() throws Exception {
        List<String> cashiers = bank.openAllTills();
        long journals = bank.count("journal");
        List<CommandResult> results = Together.run(100, number -> bank.execute(cashiers.get(number % 4), Operation.CASH_WITHDRAWAL,
                Map.of("accountNo", SARI, "amount", "100000.00")));

        assertThat(results.stream().filter(result -> result.status() == CommandStatus.POSTED)).hasSize(10);
        assertThat(results.stream().filter(result -> result.error() != null)).hasSize(90)
                .allSatisfy(result -> assertThat(result.error().code()).isEqualTo(ErrorCode.INSUFFICIENT_FUNDS));
        assertThat(bank.ledger(SARI)).isEqualTo("0.00");
        assertThat(bank.count("journal")).isEqualTo(journals + 10);
        bank.assertReconciled();
    }

    @Test
    void fiftyIdenticalRequestsPostOnce() throws Exception {
        long journals = bank.count("journal");
        String key = Bank.newKey();
        List<CommandResult> results = Together.run(50, number -> bank.execute(TELLER, Operation.TRANSFER_INTERNAL, key,
                transferPayload("001400000001", "001400000002", "100000.00")));

        assertThat(results).allSatisfy(Bank::assertPosted);
        assertThat(results.stream().filter(CommandResult::replayed)).hasSize(49);
        assertThat(results.stream().map(CommandResult::reference).distinct()).hasSize(1);
        assertThat(bank.count("journal")).isEqualTo(journals + 1);
        assertThat(bank.ledger("001400000001")).isEqualTo("12400000.00");
    }

    @Test
    void opposingTransfersNeitherLoseMoneyNorFail() throws Exception {
        List<String> accounts = List.of("001400000001", "001400000002", "001400000003", "002400000001", "003400000001");
        BigDecimal before = total(accounts);
        List<CommandResult> results = Together.run(16, seed -> {
            Random random = new Random(seed);
            return Stream.generate(() -> {
                int from = random.nextInt(accounts.size());
                int to = (from + 1 + random.nextInt(accounts.size() - 1)) % accounts.size();
                return bank.transfer(accounts.get(from), accounts.get(to), String.valueOf(1 + random.nextInt(400_000)));
            }).limit(25).toList();
        }).stream().flatMap(List::stream).toList();

        assertThat(results.stream().collect(groupingBy(CommandResult::status, counting()))).doesNotContainKey(CommandStatus.FAILED);
        assertThat(results.stream().map(CommandResult::reference).filter(Objects::nonNull)).doesNotHaveDuplicates().isNotEmpty();
        assertThat(total(accounts)).isEqualByComparingTo(before);
        bank.assertReconciled();
    }

    /** Everything that can meet at an account at once, a closing included. */
    @Test
    void mixedServicesOnTheSameAccountsKeepTheBooksInOrder() throws Exception {
        List<String> cashiers = bank.openAllTills();
        List<String> accounts = List.of("001400000001", "001400000003", SARI);
        List<CommandResult> results = Together.run(16, seed -> {
            Random random = new Random(seed);
            return Stream.generate(() -> {
                String account = accounts.get(random.nextInt(3));
                String other = accounts.get(random.nextInt(3));
                String amount = String.valueOf(1 + random.nextInt(90_000));
                String cashier = cashiers.get(seed % 4);
                return switch (seed == 0 ? 9 : random.nextInt(5)) {
                    case 0 -> bank.execute(cashier, Operation.CASH_DEPOSIT, Map.of("accountNo", account, "amount", amount));
                    case 1 -> bank.execute(cashier, Operation.CASH_WITHDRAWAL, Map.of("accountNo", account, "amount", amount));
                    case 2 -> bank.execute("CSR01", Operation.HOLD_PLACE, Map.of("accountNo", account, "amount", amount, "reason", "Dispute"));
                    case 9 -> closed("001400000003", SARI);
                    default -> bank.transfer(account, other, amount);
                };
            }).limit(15).toList();
        }).stream().flatMap(List::stream).toList();

        assertThat(results).noneMatch(result -> result.status() == CommandStatus.FAILED);
        assertThat(jdbc.sql("""
                        select count(*)
                        from (select balance_after - lag(balance_after) over (partition by account_no order by journal_no, line_no)
                                         - case dr_cr when 'C' then amount else -amount end as gap
                              from journal_line where account_no is not null and gl_code <> '1200') steps
                        where gap <> 0
                        """).query(Long.class).single()).as("balances follow the journal numbers").isZero();
        bank.assertReconciled();
    }

    private CommandResult closed(String accountNo, String payoutAccountNo) {
        CommandResult request = bank.execute("CSR01", Operation.ACCOUNT_CLOSE,
                Map.of("accountNo", accountNo, "payoutAccountNo", payoutAccountNo, "reason", "Moving"));
        return request.approvalId() == null ? request : bank.approve("BRMGR01", request);
    }

    @Test
    void aJournalIsReversedOnceHoweverManyApprovalsArriveTogether() throws Exception {
        String reference = bank.transfer("001400000001", "001400000002", "100000.00").reference();
        List<CommandResult> requests = Stream.generate(() -> bank.execute(TELLER, Operation.REVERSAL,
                Map.of("reference", reference, "reason", "Wrong account"))).limit(8).toList();
        List<CommandResult> results = Together.run(8, number -> bank.approve("HEADTLR01", requests.get(number)));
        assertThat(results.stream().filter(result -> result.status() == CommandStatus.POSTED)).hasSize(1);
        assertThat(results.stream().filter(result -> result.error() != null)).hasSize(7)
                .allSatisfy(result -> assertThat(result.error().code()).isEqualTo(ErrorCode.ALREADY_REVERSED));
        assertThat(bank.ledger("001400000001")).isEqualTo("12500000.00");
    }

    private BigDecimal total(List<String> accounts) {
        return accounts.stream().map(bank::ledger).reduce(BigDecimal.ZERO, BigDecimal::add);
    }
}
