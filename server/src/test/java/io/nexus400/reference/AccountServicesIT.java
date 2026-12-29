package io.nexus400.reference;

import static io.nexus400.support.Bank.HEAD_TELLER;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.JournalHeader;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.support.Bank;
import io.nexus400.support.Database;
import io.nexus400.support.SandboxTest;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** What the account services write. Their order of checks is covered by the shared scenarios. */
@SandboxTest
class AccountServicesIT {

    private static final String CSR = "CSR01";
    private static final String MANAGER = "BRMGR01";
    private static final String TARGET = "001400000005";

    @Autowired
    private LedgerPoster ledger;
    @Autowired
    private AccountStore accounts;
    @Autowired
    private PlatformTransactionManager transactions;
    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private Database database;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private String text(String sql, Object... parameters) {
        return jdbc.sql(sql).params(parameters).query(String.class).single();
    }

    private CommandResult close(String accountNo) {
        return bank.execute(CSR, Operation.ACCOUNT_CLOSE, Map.of("accountNo", accountNo, "payoutAccountNo", TARGET, "reason", "Moving"));
    }

    /** Books interest for a savings account of branch 001 the way the end of day does. */
    private void accrue(String accountNo, String accrued, String posted) {
        new TransactionTemplate(transactions).executeWithoutResult(transaction -> {
            BigDecimal amount = new BigDecimal(posted);
            ledger.post(JournalHeader.batch(LocalDate.of(2026, 1, 30), "test"), ledger.draft("ACS")
                    .debitGl("5010", "001", "IDR", amount).creditGl("2100", "001", "IDR", amount));
            accounts.saveAccruals(List.of(new AccountStore.Accrual(accountNo, new BigDecimal(accrued), amount)));
        });
    }

    @Test
    void aCustomerFileGetsTheNextNumberAndChangesOnlyWhatIsGiven() {
        CommandResult created = bank.execute(CSR, Operation.CIF_CREATE, Map.of("name", "Synthetic Person", "type", "INDIVIDUAL",
                "branch", "001", "riskRating", "LOW", "email", "person@example.invalid"));
        assertCompleted(created);
        String cifNo = created.result().required("cifNo").stringValue();
        assertThat(cifNo).isEqualTo("0010000008");

        assertCompleted(bank.execute(CSR, Operation.CIF_UPDATE, Map.of("cifNo", cifNo, "riskRating", "HIGH", "phone", "SYN-1")));
        assertThat(text("select name || '/' || risk_rating || '/' || email || '/' || phone || '/' || status || '/' || opened_on"
                + " from customer where cif_no = ?", cifNo))
                .isEqualTo("Synthetic Person/HIGH/person@example.invalid/SYN-1/ACTIVE/2026-01-30");
    }

    @Test
    void aCustomerWithOpenAccountsStaysActive() {
        Map<String, String> deactivation = Map.of("cifNo", "0010000003", "status", "INACTIVE");
        assertRefused(bank.execute(CSR, Operation.CIF_UPDATE, deactivation), ErrorCode.CUSTOMER_HAS_ACCOUNTS);
        jdbc.sql("update account set status = 'CLOSED', closed_on = '2026-01-30', ledger_balance = 0 where cif_no = '0010000003'").update();
        assertCompleted(bank.execute(CSR, Operation.CIF_UPDATE, deactivation));
        assertRefused(bank.execute(CSR, Operation.ACCOUNT_OPEN, Map.of("cifNo", "0010000003", "productCode", "SAV-REG", "branch", "001",
                "currency", "IDR")), ErrorCode.CUSTOMER_INACTIVE);
    }

    @Test
    void reactivationCountsAsActivityOfTheDay() {
        assertCompleted(bank.approve(HEAD_TELLER, bank.execute(CSR, Operation.ACCOUNT_REACTIVATE,
                Map.of("accountNo", "001400000006", "reason", "Customer visit"))));
        assertThat(text("select account_status || '/' || last_customer_txn_on || '/' || reactivated_on from v_account where account_no = ?",
                "001400000006")).isEqualTo("ACTIVE/2026-01-30/2026-01-30");
    }

    @Test
    void aHoldReservesMoneyUntilItsReleaseIsApproved() {
        CommandResult placed = bank.execute(CSR, Operation.HOLD_PLACE, Map.of("accountNo", TARGET, "amount", "900000.00", "reason", "Dispute"));
        assertCompleted(placed);
        assertRefused(bank.transfer(TARGET, "001400000001", "100001.00"), ErrorCode.INSUFFICIENT_FUNDS);

        String holdId = placed.result().required("holdId").stringValue();
        CommandResult released = bank.approve(HEAD_TELLER, bank.execute(CSR, Operation.HOLD_RELEASE, Map.of("holdId", holdId)));
        assertCompleted(released);
        assertThat(released.result().required("holdId").stringValue()).isEqualTo(holdId);
        assertThat(text("select hold_status || '/' || placed_by || '/' || released_by from v_hold where hold_id = ?", holdId))
                .isEqualTo("RELEASED/CSR01/CSR01");
        assertPosted(bank.transfer(TARGET, "001400000001", "100001.00"));
    }

    @Test
    void aVirtualAccountContinuesTheSeriesOfItsBranch() {
        CommandResult opened = bank.execute(CSR, Operation.VA_OPEN, Map.of("accountNo", TARGET, "name", "Synthetic invoices"));
        assertCompleted(opened);
        String vaNo = opened.result().required("vaNo").stringValue();
        assertThat(vaNo).isEqualTo("88001000000002");
        assertRefused(close(TARGET), ErrorCode.BALANCE_NOT_ZERO);

        assertCompleted(bank.execute(CSR, Operation.VA_CLOSE, Map.of("vaNo", vaNo)));
        assertRefused(bank.execute(CSR, Operation.VA_CLOSE, Map.of("vaNo", vaNo)), ErrorCode.VA_NOT_FOUND);
        assertThat(text("select va_status from v_virtual_account where va_no = ?", vaNo)).isEqualTo("CLOSED");
    }

    @Test
    void closingPaysBalanceAndInterestAndTaxesLargeBalancesOnly() {
        accrue("001400000003", "230.136986", "230.00");
        CommandResult untaxed = bank.approve(MANAGER, close("001400000003"));
        assertPosted(untaxed);
        assertThat(bank.ledger(TARGET)).isEqualTo("6600230.00");

        assertPosted(bank.transfer("001400000001", TARGET, "3000000.00"));
        accrue(TARGET, "1541.095890", "1541.00");
        assertPosted(bank.approve(MANAGER, bank.execute(CSR, Operation.ACCOUNT_CLOSE,
                Map.of("accountNo", TARGET, "payoutAccountNo", "001400000002", "reason", "Moving"))));
        assertThat(bank.ledger("001400000002")).isEqualTo("17401463.00");
        assertThat(text("select sum(amount) from journal_line where gl_code = '2200'")).isEqualTo("308.00");
        assertThat(text("select account_status || '/' || closed_on || '/' || ledger_balance || '/' || accrued_interest || '/' || accrued_posted"
                + " from v_account where account_no = ?", TARGET)).isEqualTo("CLOSED/2026-01-30/0.00/0.000000/0.00");
        bank.assertReconciled();
    }

    @Test
    void anUnfinishedPaymentKeepsTheAccountOpen() {
        assertPosted(bank.execute(TELLER, Operation.EXTERNAL_TRANSFER, Map.of("rail", "SKNBI", "fromAccountNo", "001400000003",
                "toBank", "SYNBANK", "toAccountNo", "7000000888", "beneficiaryName", "Synthetic Payee", "amount", "100000.00")));
        assertRefused(close("001400000003"), ErrorCode.BALANCE_NOT_ZERO);
    }

    @Test
    void theApproverNeedsAuthorityForWhatTheAccountHoldsNow() {
        String accountNo = "003400000001";
        CommandResult request = bank.execute("CSR31", Operation.ACCOUNT_CLOSE,
                Map.of("accountNo", accountNo, "payoutAccountNo", "003410000001", "reason", "Moving"));
        assertPosted(bank.approve("BRMGR31", bank.execute("TELLER31", Operation.TRANSFER_INTERNAL,
                Bank.transferPayload("003410000001", accountNo, "800000000.00"))));
        JdbcClient.create(database.owner()).sql("update approval set approver_roles = 'HEAD_TELLER,BRANCH_MANAGER' where approval_id = ?")
                .param(request.approvalId()).update();
        assertRefused(bank.approve("HEADTLR31", request), ErrorCode.AUTHORITY_INSUFFICIENT);
        assertPosted(bank.approve("BRMGR31", request));
        assertThat(bank.ledger("003410000001")).isEqualTo("856400000.00");
    }
}
