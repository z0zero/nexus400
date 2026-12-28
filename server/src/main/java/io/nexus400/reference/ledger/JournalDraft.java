package io.nexus400.reference.ledger;

import io.nexus400.core.catalog.Branch;
import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.GlAccount;
import io.nexus400.core.catalog.TxnCode;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Money;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * Builds the lines of one journal in contract order. Zero amounts are omitted, centralised GLs are placed at head office and
 * inter-branch lines are added on completion.
 */
public final class JournalDraft {

    private record Position(String branch, String currency) implements Comparable<Position> {
        @Override
        public int compareTo(Position other) {
            int byBranch = branch.compareTo(other.branch);
            return byBranch != 0 ? byBranch : currency.compareTo(other.currency);
        }
    }

    private final Catalog catalog;
    private final TxnCode txnCode;
    private final List<JournalLine> lines = new ArrayList<>();
    private String narrative;
    private Long reversalOf;
    private String tillId;

    public JournalDraft(Catalog catalog, String txnCode) {
        this.catalog = catalog;
        this.txnCode = catalog.txnCode(txnCode);
    }

    public JournalDraft narrative(String text) {
        this.narrative = text;
        return this;
    }

    /** Links a cash journal to the till session it moved. */
    public JournalDraft till(String id) {
        this.tillId = id;
        return this;
    }

    public JournalDraft debit(Account account, BigDecimal amount) {
        return account(account, Side.D, amount, false);
    }

    public JournalDraft credit(Account account, BigDecimal amount) {
        return account(account, Side.C, amount, false);
    }

    /** Debits a fee from the account and credits fee income at the account's branch. */
    public JournalDraft fee(Account account, BigDecimal amount) {
        account(account, Side.D, amount, true);
        return creditGl(Gl.FEE_INCOME, account.branch(), account.currency(), amount);
    }

    public JournalDraft debitGl(String gl, String relatedBranch, String currency, BigDecimal amount) {
        return gl(gl, relatedBranch, currency, Side.D, amount);
    }

    public JournalDraft creditGl(String gl, String relatedBranch, String currency, BigDecimal amount) {
        return gl(gl, relatedBranch, currency, Side.C, amount);
    }

    /** Mirrors every line of a posted journal, inter-branch lines included. */
    public JournalDraft reverse(PostedJournal original) {
        this.reversalOf = original.journalNo();
        original.lines().stream().map(JournalLine::swapped).forEach(lines::add);
        return this;
    }

    private JournalDraft account(Account account, Side side, BigDecimal amount, boolean fee) {
        return add(new JournalLine(account.branch(), account.controlGl(), account.accountNo(), account.currency(), side, amount, fee));
    }

    private JournalDraft gl(String code, String relatedBranch, String currency, Side side, BigDecimal amount) {
        GlAccount gl = catalog.glAccount(code);
        if (gl.control()) {
            throw new IllegalArgumentException("Control GL " + code + " moves only through account lines");
        }
        String branch = gl.centralised() ? Branch.HEAD_OFFICE : relatedBranch;
        return add(new JournalLine(branch, code, null, currency, side, amount, false));
    }

    private JournalDraft add(JournalLine line) {
        if (line.amount().signum() < 0) {
            throw new IllegalArgumentException("A journal line cannot be negative: " + line);
        }
        if (!Money.fitsPostingScale(line.amount(), catalog.currency(line.currency()))) {
            throw new IllegalArgumentException("A journal line exceeds the posting scale: " + line);
        }
        if (line.amount().signum() > 0) {
            lines.add(line);
        }
        return this;
    }

    /** Returns the final lines, or an empty list when nothing is to be posted. */
    List<JournalLine> complete() {
        requireBalancedCurrencies();
        List<JournalLine> completed = new ArrayList<>(lines);
        Map<Position, BigDecimal> nets = new TreeMap<>();
        lines.forEach(line -> nets.merge(new Position(line.branch(), line.currency()), line.signed(), BigDecimal::add));
        nets.forEach((position, net) -> {
            if (net.signum() != 0) {
                completed.add(new JournalLine(position.branch(), Gl.INTER_BRANCH, null, position.currency(),
                        net.signum() > 0 ? Side.C : Side.D, net.abs(), false));
            }
        });
        return List.copyOf(completed);
    }

    private void requireBalancedCurrencies() {
        Map<String, BigDecimal> nets = new TreeMap<>();
        lines.forEach(line -> nets.merge(line.currency(), line.signed(), BigDecimal::add));
        nets.forEach((currency, net) -> {
            if (net.signum() != 0) {
                throw new NxException(ErrorCode.UNBALANCED_JOURNAL, null, currency + " differs by " + Money.text(net.abs()) + ".");
            }
        });
    }

    TxnCode txnCode() {
        return txnCode;
    }

    String narrative() {
        return narrative;
    }

    Long reversalOf() {
        return reversalOf;
    }

    String tillId() {
        return tillId;
    }
}
