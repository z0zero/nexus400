package io.nexus400.reference.gl;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.GlAccount;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.cash.Vault;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.JournalLine;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.Side;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.ObjIntConsumer;
import org.springframework.stereotype.Component;

/** A journal that finance enters by hand. Each check looks at all lines before the next one starts. */
@Component
class GlJournalHandler implements CommandHandler<GlJournalHandler.Payload> {

    record Line(String branch, String gl, String currency, Side drCr, BigDecimal amount) {

        JournalLine posted() {
            return new JournalLine(branch, gl, null, currency, drCr, amount, false);
        }
    }

    record Payload(String narrative, List<Line> lines) {
    }

    private final Catalog catalog;
    private final Vault vault;
    private final LedgerPoster ledger;

    GlJournalHandler(Catalog catalog, Vault vault, LedgerPoster ledger) {
        this.catalog = catalog;
        this.vault = vault;
        this.ledger = ledger;
    }

    @Override
    public Operation operation() {
        return Operation.GL_JOURNAL;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        List<Line> lines = payload.lines();
        List<JournalLine> posted = lines.stream().map(Line::posted).toList();
        forEach(lines, this::requireKnownCodes);
        forEach(lines, this::requireManualGl);
        requireBalance(posted);
        forEach(lines, (line, index) ->
                AccountRules.requireScale(line.amount(), catalog.currency(line.currency()), field(index, "amount")));
        vault.lock(posted);
        vault.requireCash(posted, "lines");

        String origin = context.originBranch(null);
        String summary = "Manual journal of " + lines.size() + " lines: " + payload.narrative();
        return new Prepared(ApprovalTerms.withoutAmount(origin, summary), () ->
                Effect.postedOrCompleted(ledger.post(context.journalHeader(origin), draft(payload))));
    }

    private static void forEach(List<Line> lines, ObjIntConsumer<Line> check) {
        for (int index = 0; index < lines.size(); index++) {
            check.accept(lines.get(index), index);
        }
    }

    private void requireKnownCodes(Line line, int index) {
        if (catalog.findBranch(line.branch()).isEmpty()) {
            throw NxException.invalid(field(index, "branch"), "Unknown branch.");
        }
        if (catalog.findCurrency(line.currency()).isEmpty()) {
            throw NxException.invalid(field(index, "currency"), "Unknown currency.");
        }
    }

    private void requireManualGl(Line line, int index) {
        if (catalog.findGlAccount(line.gl()).filter(GlAccount::manual).isEmpty()) {
            throw NxException.onField(ErrorCode.GL_ACCOUNT_INVALID, field(index, "gl"));
        }
    }

    /** Checked here and not only by the ledger, because an unbalanced journal is reported before a scale problem. */
    private static void requireBalance(List<JournalLine> lines) {
        Map<String, BigDecimal> nets = new TreeMap<>();
        lines.forEach(line -> nets.merge(line.currency(), line.signed(), BigDecimal::add));
        nets.forEach((currency, net) -> {
            if (net.signum() != 0) {
                throw new NxException(ErrorCode.UNBALANCED_JOURNAL, "lines",
                        currency + " differs by " + net.abs().toPlainString() + ".");
            }
        });
    }

    private static String field(int index, String name) {
        return "lines[" + index + "]." + name;
    }

    private JournalDraft draft(Payload payload) {
        JournalDraft draft = ledger.draft("GLJ").narrative(payload.narrative());
        payload.lines().forEach(line -> {
            if (line.drCr() == Side.D) {
                draft.debitGl(line.gl(), line.branch(), line.currency(), line.amount());
            } else {
                draft.creditGl(line.gl(), line.branch(), line.currency(), line.amount());
            }
        });
        return draft;
    }
}
