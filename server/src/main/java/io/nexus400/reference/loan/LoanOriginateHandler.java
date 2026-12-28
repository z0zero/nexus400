package io.nexus400.reference.loan;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.Product;
import io.nexus400.core.catalog.ProductKind;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
import io.nexus400.core.money.Rounding;
import io.nexus400.reference.account.AccountOpening;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.rules.RepaymentPlan;
import java.math.BigDecimal;
import java.util.Map;
import org.springframework.stereotype.Component;

/** Grants a loan, pays it out to the settlement account and takes the provision fee from there. */
@Component
class LoanOriginateHandler implements CommandHandler<LoanOriginateHandler.Payload> {

    record Payload(String cifNo, String productCode, BigDecimal principal, int termMonths, String settlementAccountNo) {
    }

    private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);

    private final Catalog catalog;
    private final AccountStore accounts;
    private final AccountOpening opening;
    private final LoanStore loans;
    private final LedgerPoster ledger;

    LoanOriginateHandler(Catalog catalog, AccountStore accounts, AccountOpening opening, LoanStore loans, LedgerPoster ledger) {
        this.catalog = catalog;
        this.accounts = accounts;
        this.opening = opening;
        this.loans = loans;
        this.ledger = ledger;
    }

    @Override
    public Operation operation() {
        return Operation.LOAN_ORIGINATE;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        // Accounts are locked before customers, but the contract wants the customer judged first.
        Map<String, Account> locked = accounts.lock(payload.settlementAccountNo());
        opening.requireActiveCustomer(payload.cifNo(), "cifNo");
        Product product = catalog.findProduct(payload.productCode()).filter(found -> found.kind() == ProductKind.LOAN)
                .orElseThrow(() -> NxException.onField(ErrorCode.PRODUCT_NOT_ELIGIBLE, "productCode"));
        Account settlement = AccountRules.existing(locked, payload.settlementAccountNo(), "settlementAccountNo");
        if (!settlement.cifNo().equals(payload.cifNo())) {
            throw new NxException(ErrorCode.PRODUCT_NOT_ELIGIBLE, "settlementAccountNo", "The account belongs to another customer.");
        }
        AccountRules.requireCreditable(settlement, "settlementAccountNo");
        AccountRules.requireUnrestrictedDebit(settlement, "settlementAccountNo");
        Currency rupiah = catalog.baseCurrency();
        AccountRules.requireCurrency(settlement, rupiah, "settlementAccountNo");
        AccountRules.requireScale(payload.principal(), rupiah, "principal");
        requireOfferedTerms(product, payload);
        context.requireBranch(settlement.branch(), "settlementAccountNo");

        String origin = context.originBranch(null);
        String summary = "Lend " + Money.text(payload.principal()) + " " + rupiah.code() + " for " + payload.termMonths()
                + " months to customer " + payload.cifNo();
        return new Prepared(new ApprovalTerms(origin, payload.principal(), rupiah.code(), summary),
                () -> disburse(context, origin, settlement, product, payload));
    }

    private static void requireOfferedTerms(Product product, Payload payload) {
        if (payload.principal().compareTo(product.minPrincipal()) < 0 || payload.principal().compareTo(product.maxPrincipal()) > 0) {
            throw new NxException(ErrorCode.LOAN_TERMS_INVALID, "principal", "Between " + Money.text(product.minPrincipal()) + " and "
                    + Money.text(product.maxPrincipal()) + ".");
        }
        if (payload.termMonths() < product.minTermMonths() || payload.termMonths() > product.maxTermMonths()) {
            throw new NxException(ErrorCode.LOAN_TERMS_INVALID, "termMonths",
                    "Between " + product.minTermMonths() + " and " + product.maxTermMonths() + " months.");
        }
    }

    private Effect disburse(CommandContext context, String origin, Account settlement, Product product, Payload payload) {
        Currency currency = catalog.currency(settlement.currency());
        String accountNo = opening.open(settlement.cifNo(), settlement.branch(), product, currency.code(), context.businessDate());
        RepaymentPlan plan = RepaymentPlan.annuity(payload.principal(), product.rate(), payload.termMonths(), context.businessDate(),
                currency);
        loans.insert(new Loan(accountNo, settlement.accountNo(), payload.principal(), product.rate(), product.penaltyRate(),
                payload.termMonths(), context.businessDate(), plan.payment(), Loan.Status.ACTIVE),
                plan.lines().stream().map(line -> new Instalment(accountNo, line.number(), line.dueDate(), line.principal(),
                        line.interest(), Instalment.State.SCHEDULED, null)).toList());
        BigDecimal fee = Rounding.round(payload.principal().multiply(product.provisionFeeRate()).divide(HUNDRED), currency);
        Account loan = accounts.lock(accountNo).get(accountNo);
        return Effect.postedOrCompleted(ledger.post(context.journalHeader(origin), ledger.draft("LND")
                .debit(loan, payload.principal())
                .credit(settlement, payload.principal())
                .fee(settlement, fee))).with("accountNo", accountNo);
    }
}
