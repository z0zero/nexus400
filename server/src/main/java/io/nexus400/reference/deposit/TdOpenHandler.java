package io.nexus400.reference.deposit;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.Product;
import io.nexus400.core.catalog.ProductKind;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
import io.nexus400.reference.account.AccountOpening;
import io.nexus400.reference.deposit.TermDeposit.Instruction;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.rules.DepositCycle;
import java.math.BigDecimal;
import org.springframework.stereotype.Component;

/** Moves money into a new deposit account at the rate of the day. */
@Component
class TdOpenHandler implements CommandHandler<TdOpenHandler.Payload> {

    record Payload(String fromAccountNo, String productCode, BigDecimal amount, Instruction instruction) {
    }

    private final Catalog catalog;
    private final AccountStore accounts;
    private final AccountOpening opening;
    private final TermDepositStore deposits;
    private final LedgerPoster ledger;

    TdOpenHandler(Catalog catalog, AccountStore accounts, AccountOpening opening, TermDepositStore deposits, LedgerPoster ledger) {
        this.catalog = catalog;
        this.accounts = accounts;
        this.opening = opening;
        this.deposits = deposits;
        this.ledger = ledger;
    }

    @Override
    public Operation operation() {
        return Operation.TD_OPEN;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        Account source = AccountRules.existing(accounts.lock(payload.fromAccountNo()), payload.fromAccountNo(), "fromAccountNo");
        AccountRules.requireDebitable(source, "fromAccountNo");
        Product product = catalog.findProduct(payload.productCode()).filter(found -> found.kind() == ProductKind.TERM_DEPOSIT)
                .orElseThrow(() -> NxException.onField(ErrorCode.PRODUCT_NOT_ELIGIBLE, "productCode"));
        Currency rupiah = catalog.baseCurrency();
        AccountRules.requireCurrency(source, rupiah, "fromAccountNo");
        AccountRules.requireScale(payload.amount(), rupiah, "amount");
        if (payload.amount().compareTo(product.minPlacement()) < 0) {
            throw new NxException(ErrorCode.AMOUNT_INVALID, "amount",
                    "The minimum placement is " + Money.text(product.minPlacement()) + ".");
        }
        AccountRules.requireFunds(source, payload.amount(), "amount");
        opening.requireActiveCustomer(source.cifNo(), "fromAccountNo");

        String origin = context.originBranch(source.branch());
        String summary = "Place " + Money.text(payload.amount()) + " " + rupiah.code() + " from " + source.accountNo() + " as "
                + product.code();
        return new Prepared(new ApprovalTerms(origin, payload.amount(), rupiah.code(), summary),
                () -> place(context, origin, source, product, payload));
    }

    private Effect place(CommandContext context, String origin, Account source, Product product, Payload payload) {
        String accountNo = opening.open(source.cifNo(), source.branch(), product, source.currency(), context.businessDate());
        DepositCycle cycle = DepositCycle.starting(context.businessDate(), product.termMonths(), payload.amount(), product.rate());
        deposits.insert(TermDeposit.running(accountNo, source.accountNo(), product.termMonths(), cycle, payload.instruction()));
        Account deposit = accounts.lock(accountNo).get(accountNo);
        return Effect.postedOrCompleted(ledger.post(context.journalHeader(origin), ledger.draft("TDO")
                .debit(source, payload.amount())
                .credit(deposit, payload.amount()))).with("accountNo", accountNo);
    }
}
