package io.nexus400.reference.ledger;

import java.math.BigDecimal;
import java.util.List;

/** The headline amount of a journal: its debits without inter-branch lines, in the currency of the first line. */
public record JournalAmount(BigDecimal amount, String currency) {

    public static JournalAmount of(List<JournalLine> lines) {
        String currency = lines.getFirst().currency();
        BigDecimal total = lines.stream()
                .filter(line -> line.side() == Side.D && !Gl.INTER_BRANCH.equals(line.gl()) && line.currency().equals(currency))
                .map(JournalLine::amount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        return new JournalAmount(total, currency);
    }
}
