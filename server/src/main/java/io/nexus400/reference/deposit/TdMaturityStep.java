package io.nexus400.reference.deposit;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.Product;
import io.nexus400.core.money.Money;
import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.deposit.TermDeposit.Instruction;
import io.nexus400.reference.deposit.TermDeposit.Status;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.AccountStore.Accrual;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.parameter.ParameterStore;
import io.nexus400.rules.DepositCycle;
import io.nexus400.rules.InterestTax;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Component;

/** Pays the interest of deposits whose term has ended, then repays the principal or starts the next term. */
@Component
class TdMaturityStep implements BatchStep {

    private final Catalog catalog;
    private final ParameterStore parameters;
    private final AccountStore accounts;
    private final TermDepositStore deposits;
    private final LedgerPoster ledger;

    TdMaturityStep(Catalog catalog, ParameterStore parameters, AccountStore accounts, TermDepositStore deposits, LedgerPoster ledger) {
        this.catalog = catalog;
        this.parameters = parameters;
        this.accounts = accounts;
        this.deposits = deposits;
        this.ledger = ledger;
    }

    @Override
    public StepName name() {
        return StepName.TD_MATURITY;
    }

    @Override
    public Tally run(BatchContext context, Part part) {
        InterestTax interestTax = parameters.interestTax();
        deposits.lockMaturing(context.businessDate());
        // Read after the lock: an instruction may still change while the day is closed.
        List<TermDeposit> maturing = deposits.maturing(context.businessDate());
        int journals = 0;
        for (TermDeposit deposit : maturing) {
            journals += settle(context, deposit, interestTax).isPresent() ? 1 : 0;
        }
        return new Tally(maturing.size(), journals);
    }

    private Optional<Posting> settle(BatchContext context, TermDeposit deposit, InterestTax interestTax) {
        Map<String, Account> locked = accounts.lock(deposit.accountNo(), deposit.linkedAccountNo());
        Account account = locked.get(deposit.accountNo());
        Account linked = locked.get(deposit.linkedAccountNo());
        Account payee = deposit.instruction() == Instruction.ROLLOVER_ALL ? account : linked;
        BigDecimal gross = account.accruedPosted();
        BigDecimal tax = interestTax.on(gross, deposit.principal(), catalog.currency(account.currency()));
        BigDecimal repaid = deposit.instruction() == Instruction.PAYOUT ? account.ledger() : Money.ZERO;

        JournalDraft draft = ledger.draft("TDM")
                .debitGl(Gl.INTEREST_PAYABLE, account.branch(), account.currency(), gross)
                .credit(payee, gross)
                .debit(payee, tax)
                .creditGl(Gl.TAX_PAYABLE, account.branch(), account.currency(), tax)
                .debit(account, repaid)
                .credit(linked, repaid);
        Optional<Posting> posting = ledger.post(context.journalHeader(), draft);
        deposits.recordCycle(deposit, context.businessDate(), gross, tax, posting.orElse(null));
        switch (deposit.instruction()) {
            case PAYOUT -> {
                accounts.close(account.accountNo(), context.businessDate());
                deposits.end(account.accountNo(), Status.MATURED);
            }
            case ROLLOVER_PRINCIPAL -> rollOver(deposit, account, deposit.principal());
            case ROLLOVER_ALL -> rollOver(deposit, account, deposit.principal().add(gross).subtract(tax));
        }
        return posting;
    }

    /** The next term starts where the last one ended, also when that day was not a business day, on the terms offered now. */
    private void rollOver(TermDeposit finished, Account account, BigDecimal principal) {
        Product product = catalog.product(account.productCode());
        DepositCycle next = DepositCycle.starting(finished.maturityDate(), product.termMonths(), principal, product.rate());
        deposits.rollOver(TermDeposit.running(finished.accountNo(), finished.linkedAccountNo(), product.termMonths(), next,
                finished.instruction()));
        accounts.saveAccruals(List.of(new Accrual(finished.accountNo(), Money.ZERO, Money.ZERO)));
    }
}
