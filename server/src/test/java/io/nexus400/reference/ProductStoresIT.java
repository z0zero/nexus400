package io.nexus400.reference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.nexus400.core.command.Channel;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.reference.deposit.TermDeposit;
import io.nexus400.reference.deposit.TermDepositStore;
import io.nexus400.reference.fx.FxRate;
import io.nexus400.reference.fx.FxRateStore;
import io.nexus400.reference.ledger.JournalHeader;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.loan.Instalment;
import io.nexus400.reference.loan.Loan;
import io.nexus400.reference.loan.LoanStore;
import io.nexus400.reference.suspense.SuspenseItem;
import io.nexus400.reference.suspense.SuspenseStore;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;

/** What the product stores write can be read back and satisfies the constraints of the schema. Every test is rolled back. */
@SandboxTest
@Transactional
class ProductStoresIT {

    private static final LocalDate TODAY = LocalDate.of(2026, 1, 30);
    private static final BigDecimal AMOUNT = new BigDecimal("500000.00");
    private static final String SEEDED_DEPOSIT = "001500000001";
    private static final String SEEDED_LOAN = "001700000001";

    @Autowired
    private Bank bank;
    @Autowired
    private LedgerPoster ledger;
    @Autowired
    private SuspenseStore suspense;
    @Autowired
    private FxRateStore rates;
    @Autowired
    private TermDepositStore deposits;
    @Autowired
    private LoanStore loans;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private Posting post(String debitGl, String creditGl) {
        JournalHeader header = new JournalHeader(TODAY, "000", Channel.RAIL, "RAIL01", null, null, null, "test");
        return ledger.post(header, ledger.draft("SUS").debitGl(debitGl, "000", "IDR", AMOUNT).creditGl(creditGl, "000", "IDR", AMOUNT))
                .orElseThrow();
    }

    @Test
    void aSuspenseItemIsOpenUntilItIsResolved() {
        Posting parked = post("1110", "2300");
        String id = suspense.insert(new SuspenseStore.NewItem("BIFAST", "001400009999", AMOUNT, "IDR", ErrorCode.ACCOUNT_NOT_FOUND,
                "SYNBANK", "Synthetic Sender"), parked);
        assertThat(suspense.lockOpen(id)).contains(new SuspenseItem(id, "BIFAST", AMOUNT, "Synthetic Sender", parked.reference()));

        suspense.resolve(id, post("2300", "1110"));
        assertThat(suspense.lockOpen(id)).isEmpty();
        assertThat(jdbc.sql("select suspense_status || ' ' || reason from v_suspense").query(String.class).single())
                .isEqualTo("RESOLVED ACCOUNT_NOT_FOUND");
    }

    @Test
    void theLatestRateOnOrBeforeADateCountsAndCanBeReplaced() {
        FxRate rate = new FxRate("USD", TODAY, new BigDecimal("16000.000000"), new BigDecimal("16100.000000"), new BigDecimal("16200.500000"));
        rates.save(new FxRate("USD", TODAY, BigDecimal.ONE, BigDecimal.ONE, BigDecimal.ONE));
        rates.save(rate);
        assertThat(rates.latest("USD", TODAY.plusDays(3))).contains(rate);
        assertThat(rates.latest("USD", TODAY.minusDays(1)).orElseThrow().rateDate()).isEqualTo(TODAY.minusDays(1));
        assertThat(rates.latest("USD", LocalDate.of(2020, 1, 1))).isEmpty();
    }

    @Test
    void aTermDepositRollsOverOncePerMaturityDate() {
        TermDeposit seeded = deposits.find(SEEDED_DEPOSIT).orElseThrow();
        LocalDate maturity = seeded.maturityDate();
        assertThat(deposits.maturing(maturity.minusDays(1))).isEmpty();
        assertThat(deposits.maturing(maturity)).containsExactly(seeded);

        deposits.changeInstruction(SEEDED_DEPOSIT, TermDeposit.Instruction.ROLLOVER_ALL);
        deposits.recordCycle(seeded, maturity, AMOUNT, BigDecimal.ZERO, null);
        deposits.rollOver(new TermDeposit(SEEDED_DEPOSIT, seeded.linkedAccountNo(), seeded.principal().add(AMOUNT), seeded.rate(), 1,
                maturity, maturity.plusMonths(1), TermDeposit.Instruction.ROLLOVER_ALL, TermDeposit.Status.ACTIVE));
        TermDeposit next = deposits.find(SEEDED_DEPOSIT).orElseThrow();
        assertThat(next.startDate()).isEqualTo(maturity);
        assertThat(next.instruction()).isEqualTo(TermDeposit.Instruction.ROLLOVER_ALL);

        deposits.end(SEEDED_DEPOSIT, TermDeposit.Status.BROKEN);
        assertThat(deposits.maturing(maturity.plusYears(1))).isEmpty();
        assertThatThrownBy(() -> deposits.recordCycle(seeded, maturity, AMOUNT, BigDecimal.ZERO, null))
                .isInstanceOf(DuplicateKeyException.class);
    }

    @Test
    void anInstalmentIsDueThenPaidAndAPayoffCancelsTheRest() {
        Instalment first = loans.instalments(SEEDED_LOAN).getFirst();
        assertThat(loans.instalments(Instalment.State.SCHEDULED, first.dueDate())).containsExactly(first);
        loans.markDue(first, first.dueDate());
        assertThat(loans.instalments(Instalment.State.DUE, first.dueDate())).extracting(Instalment::recognisedOn)
                .containsExactly(first.dueDate());

        loans.markPaid(first, BigDecimal.ZERO, post("1110", "2300"));
        loans.payOff(SEEDED_LOAN);
        assertThat(loans.find(SEEDED_LOAN).orElseThrow().status()).isEqualTo(Loan.Status.PAID_OFF);
        assertThat(loans.instalments(SEEDED_LOAN)).extracting(Instalment::state).startsWith(Instalment.State.PAID, Instalment.State.CANCELLED)
                .containsOnly(Instalment.State.PAID, Instalment.State.CANCELLED);
    }

    @Test
    void newProductsAreStoredWithTheirTerms() {
        String loanAccount = "001400000001";
        Loan loan = new Loan(loanAccount, "001400000002", AMOUNT, new BigDecimal("12.000000"), new BigDecimal("5.000000"), 1, TODAY,
                AMOUNT, Loan.Status.ACTIVE);
        Instalment only = new Instalment(loanAccount, 1, TODAY.plusMonths(1), AMOUNT, new BigDecimal("5000.00"), Instalment.State.SCHEDULED, null);
        loans.insert(loan, List.of(only));
        assertThat(loans.find(loanAccount)).contains(loan);
        assertThat(loans.instalments(loanAccount)).containsExactly(only);

        TermDeposit deposit = new TermDeposit("001400000003", "001400000001", AMOUNT, new BigDecimal("3.250000"), 1, TODAY,
                TODAY.plusMonths(1), TermDeposit.Instruction.PAYOUT, TermDeposit.Status.ACTIVE);
        deposits.insert(deposit);
        assertThat(deposits.find("001400000003")).contains(deposit);
    }
}
