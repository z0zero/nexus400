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

@SandboxTest
class ConcurrencyIT {

    private static final String SARI = "001400000005";

    @Autowired
    private Bank bank;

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

    private BigDecimal total(List<String> accounts) {
        return accounts.stream().map(bank::ledger).reduce(BigDecimal.ZERO, BigDecimal::add);
    }
}
