package io.nexus400.reference.cash;

import io.nexus400.core.money.Money;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.JournalHeader;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.Posting;
import java.math.BigDecimal;
import java.util.Optional;
import org.springframework.stereotype.Component;

/** Ends a till session: counted cash returns to the vault, a difference becomes a shortage or an overage. */
@Component
public class TillClosing {

    private final TillStore tills;
    private final LedgerPoster ledger;

    TillClosing(TillStore tills, LedgerPoster ledger) {
        this.tills = tills;
        this.ledger = ledger;
    }

    /** Expects the till to be locked. Returns empty when nothing was in the till and nothing was counted. */
    public Optional<Posting> close(JournalHeader header, Till till, BigDecimal counted) {
        BigDecimal difference = counted.subtract(till.expected());
        JournalDraft draft = ledger.draft("TIC").till(till.tillId())
                .debitGl(Gl.VAULT_CASH, till.branch(), till.currency(), counted)
                .debitGl(Gl.CASH_SHORTAGE, till.branch(), till.currency(), difference.negate().max(Money.ZERO))
                .creditGl(Gl.TELLER_CASH, till.branch(), till.currency(), till.expected())
                .creditGl(Gl.CASH_OVERAGE, till.branch(), till.currency(), difference.max(Money.ZERO));
        tills.close(till.tillId(), counted, header.maker());
        return ledger.post(header, draft);
    }
}
