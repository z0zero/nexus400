package io.nexus400.reference.risk;

import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.Posting;
import java.math.BigDecimal;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;

/** Money a customer moved on one account. All rules look at rupiah journals only. */
record Movement(Account account, BigDecimal amount) {

    private static final Set<String> CASH_CODES = Set.of("DEP", "WDL");

    static Stream<Movement> debits(Posting posting) {
        return posting.customerDebits().entrySet().stream()
                .map(debit -> new Movement(posting.accounts().get(debit.getKey()), debit.getValue()))
                .filter(movement -> movement.account().currency().equals("IDR"));
    }

    /** Cash over the counter always moves exactly one customer account. */
    static Optional<Movement> cash(Posting posting) {
        if (!CASH_CODES.contains(posting.txnCode().code())) {
            return Optional.empty();
        }
        return posting.lines().stream()
                .filter(line -> line.accountNo() != null && line.currency().equals("IDR"))
                .map(line -> new Movement(posting.accounts().get(line.accountNo()), line.amount()))
                .findFirst();
    }

    RiskRule.Finding finding(BigDecimal amount, String detail) {
        return new RiskRule.Finding(account.accountNo(), account.cifNo(), amount, detail);
    }
}
