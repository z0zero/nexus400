package io.nexus400.reference.ledger;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.sandbox.FaultPoint;
import io.nexus400.reference.fault.FaultPoints;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/**
 * The only writer of journals and account balances. Must be called inside a transaction; everything it writes commits or
 * disappears together.
 */
@Component
public class LedgerPoster {

    private final Catalog catalog;
    private final AccountStore accounts;
    private final JournalStore journals;
    private final ChannelLimits limits;
    private final PostingInspector inspector;
    private final FaultPoints faults;

    LedgerPoster(Catalog catalog, AccountStore accounts, JournalStore journals, ChannelLimits limits, PostingInspector inspector,
            FaultPoints faults) {
        this.catalog = catalog;
        this.accounts = accounts;
        this.journals = journals;
        this.limits = limits;
        this.inspector = inspector;
        this.faults = faults;
    }

    public JournalDraft draft(String txnCode) {
        return new JournalDraft(catalog, txnCode);
    }

    /** Posts the journal, or returns empty when the draft has no lines. */
    public Optional<Posting> post(JournalHeader header, JournalDraft draft) {
        List<JournalLine> lines = draft.complete();
        if (lines.isEmpty()) {
            return Optional.empty();
        }
        Map<String, Account> before = accounts.lock(accountNos(lines));
        Map<String, BigDecimal> balances = new LinkedHashMap<>();
        List<BigDecimal> balancesAfter = runningBalances(lines, before, balances);

        long journalNo = journals.nextJournalNo();
        String reference = journals.insertHeader(journalNo, header, draft, lines);
        journals.insertLines(journalNo, header.businessDate(), lines, balancesAfter);
        saveBalances(before, balances);

        Posting posting = new Posting(journalNo, reference, draft.txnCode(), header, lines, before, List.of());
        if (draft.txnCode().customerInitiated()) {
            accounts.saveCustomerActivity(before.keySet(), header.businessDate());
            limits.consume(header.channel(), header.businessDate(), posting.customerDebits());
        }
        return Optional.of(posting.withRiskFlags(inspector.inspect(posting)));
    }

    private static Set<String> accountNos(List<JournalLine> lines) {
        return lines.stream().map(JournalLine::accountNo).filter(Objects::nonNull).collect(Collectors.toSet());
    }

    /** Computes the balance after each line and leaves the final balance per account in {@code balances}. */
    private static List<BigDecimal> runningBalances(List<JournalLine> lines, Map<String, Account> before,
            Map<String, BigDecimal> balances) {
        List<BigDecimal> balancesAfter = new ArrayList<>(lines.size());
        for (JournalLine line : lines) {
            if (line.accountNo() == null) {
                balancesAfter.add(null);
                continue;
            }
            Account account = before.get(line.accountNo());
            balancesAfter.add(balances.merge(line.accountNo(), account.ledger().add(account.effectOf(line)),
                    (current, first) -> current.add(account.effectOf(line))));
        }
        balances.forEach((accountNo, balance) -> {
            if (balance.signum() < 0) {
                throw new NxException(ErrorCode.INSUFFICIENT_FUNDS, null, "Posting would overdraw " + accountNo + ".");
            }
        });
        return balancesAfter;
    }

    /** Decreases go first, so that the sandbox fault can stop the engine when only one side has moved. */
    private void saveBalances(Map<String, Account> before, Map<String, BigDecimal> balances) {
        Map<Boolean, Map<String, BigDecimal>> byDirection = balances.entrySet().stream().collect(Collectors.partitioningBy(
                balance -> balance.getValue().compareTo(before.get(balance.getKey()).ledger()) < 0,
                Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue)));
        accounts.saveBalances(byDirection.get(true));
        faults.hit(FaultPoint.AFTER_DEBIT);
        accounts.saveBalances(byDirection.get(false));
    }
}
