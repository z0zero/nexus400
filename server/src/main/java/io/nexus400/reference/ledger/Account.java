package io.nexus400.reference.ledger;

import io.nexus400.core.catalog.ProductKind;
import io.nexus400.core.money.Money;
import java.math.BigDecimal;
import java.time.LocalDate;

/** An account as it stood when its row was locked. */
public record Account(
        String accountNo,
        String cifNo,
        String branch,
        String productCode,
        ProductKind kind,
        String controlGl,
        String currency,
        AccountStatus status,
        Restriction restriction,
        BigDecimal ledger,
        BigDecimal holds,
        BigDecimal minBalance,
        BigDecimal accruedInterest,
        BigDecimal accruedPosted,
        LocalDate openedOn,
        LocalDate lastCustomerTxnOn,
        LocalDate reactivatedOn) {

    /** Only savings and giro money can be drawn freely; deposits and loans report zero. */
    public BigDecimal available() {
        return kind.transactional() ? ledger.subtract(holds).subtract(minBalance) : Money.ZERO;
    }

    /** Ledger change caused by a line. Deposits grow with credits, loans with debits. */
    BigDecimal effectOf(JournalLine line) {
        return kind == ProductKind.LOAN ? line.signed() : line.signed().negate();
    }

    Account withHolds(BigDecimal amount) {
        return new Account(accountNo, cifNo, branch, productCode, kind, controlGl, currency, status, restriction, ledger, amount,
                minBalance, accruedInterest, accruedPosted, openedOn, lastCustomerTxnOn, reactivatedOn);
    }
}
