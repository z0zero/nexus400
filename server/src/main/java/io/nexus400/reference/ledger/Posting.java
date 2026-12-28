package io.nexus400.reference.ledger;

import io.nexus400.core.catalog.TxnCode;
import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;

/**
 * A journal that was just written in the current transaction.
 *
 * @param accounts the touched accounts as they were before the posting
 * @param riskFlags identifiers of the risk flags it raised
 */
public record Posting(long journalNo, String reference, TxnCode txnCode, JournalHeader header, List<JournalLine> lines,
        Map<String, Account> accounts, List<String> riskFlags) {

    /** What customers drew per account, fees excluded. Empty for journals no customer initiated. */
    public Map<String, BigDecimal> customerDebits() {
        return debits(line -> !line.fee());
    }

    /** What left each account on a customer's instruction, fees included. Empty for journals no customer initiated. */
    public Map<String, BigDecimal> customerDebitsWithFees() {
        return debits(line -> true);
    }

    private Map<String, BigDecimal> debits(Predicate<JournalLine> counted) {
        Map<String, BigDecimal> debits = new LinkedHashMap<>();
        if (txnCode.customerInitiated()) {
            lines.stream()
                    .filter(line -> line.accountNo() != null && line.side() == Side.D && counted.test(line))
                    .forEach(line -> debits.merge(line.accountNo(), line.amount(), BigDecimal::add));
        }
        return debits;
    }

    Posting withRiskFlags(List<String> flagIds) {
        return new Posting(journalNo, reference, txnCode, header, lines, accounts, List.copyOf(flagIds));
    }
}
