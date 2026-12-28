package io.nexus400.reference.risk;

import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.Posting;
import java.math.BigDecimal;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;

/** Money a customer moved on one account. */
record Movement(Account account, BigDecimal amount) {

    private static final Set<String> CASH_CODES = Set.of("DEP", "WDL");

    /** Debits of savings and giro accounts, fees included, in any currency. */
    static Stream<Movement> debits(Posting posting) {
        return posting.customerDebitsWithFees().entrySet().stream()
                .map(debit -> new Movement(posting.accounts().get(debit.getKey()), debit.getValue()))
                .filter(movement -> movement.account().kind().transactional());
    }

    /** The thresholds of the amount rules are in rupiah and other currencies are not converted. */
    static Stream<Movement> rupiahDebits(Posting posting) {
        return debits(posting).filter(movement -> movement.account().currency().equals("IDR"));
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
