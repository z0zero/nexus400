package io.nexus400.reference.savings;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.Product;
import io.nexus400.core.money.Money;
import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.savings.PeriodEndStore.Fee;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/** Charges the monthly fee to active accounts, as far as their available balance goes. Restrictions do not protect from it. */
@Component
class MonthlyFeeStep implements BatchStep {

    private final Map<String, BigDecimal> feeByProduct;
    private final PeriodEndStore periodEnds;
    private final AccountSweep sweep;
    private final LedgerPoster ledger;

    MonthlyFeeStep(Catalog catalog, PeriodEndStore periodEnds, AccountSweep sweep, LedgerPoster ledger) {
        this.feeByProduct = catalog.products().stream()
                .filter(product -> product.monthlyFee() != null && Money.isPositive(product.monthlyFee()))
                .collect(Collectors.toUnmodifiableMap(Product::code, Product::monthlyFee));
        this.periodEnds = periodEnds;
        this.sweep = sweep;
        this.ledger = ledger;
    }

    @Override
    public StepName name() {
        return StepName.MONTHLY_FEE;
    }

    @Override
    public List<Part> parts(BatchContext context) {
        return periodEnds.branchesWithoutFee(feeByProduct.keySet(), context.businessDate());
    }

    @Override
    public Tally run(BatchContext context, Part branch) {
        List<Fee> fees = new ArrayList<>();
        sweep.forEach(periodEnds.accountsWithoutFee(feeByProduct.keySet(), branch.branch(), context.businessDate()),
                account -> fees.add(charge(context, account)));
        periodEnds.insertFees(fees, context.businessDate());
        return new Tally(fees.size(), (int) fees.stream().map(Fee::journalNo).filter(Objects::nonNull).count());
    }

    private Fee charge(BatchContext context, Account account) {
        BigDecimal amount = feeByProduct.get(account.productCode()).min(account.available().max(Money.ZERO));
        Optional<Posting> posting = ledger.post(context.journalHeader(), ledger.draft("FEE").fee(account, amount));
        return new Fee(account.accountNo(), amount, posting.map(Posting::journalNo).orElse(null));
    }
}
