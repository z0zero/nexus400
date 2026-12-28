package io.nexus400.reference.rail;

import io.nexus400.core.catalog.Branch;
import io.nexus400.core.catalog.Catalog;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.JournalHeader;
import io.nexus400.reference.ledger.JournalStore;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.PostedJournal;
import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.rail.PaymentOrder.Status;
import org.springframework.stereotype.Component;

/** Ends an order: money in outgoing clearing leaves to the rail or returns to the customer. Expects the order to be locked. */
@Component
public class RailSettlement {

    private final PaymentOrderStore orders;
    private final JournalStore journals;
    private final LedgerPoster ledger;
    private final Catalog catalog;

    RailSettlement(PaymentOrderStore orders, JournalStore journals, LedgerPoster ledger, Catalog catalog) {
        this.orders = orders;
        this.journals = journals;
        this.ledger = ledger;
        this.catalog = catalog;
    }

    public Posting settle(PaymentOrder order, JournalHeader header) {
        String currency = catalog.baseCurrency().code();
        Posting posting = post(header, ledger.draft("EXS").narrative("Settlement of " + order.orderId())
                .debitGl(Gl.OUTGOING_CLEARING, Branch.HEAD_OFFICE, currency, order.amount())
                .creditGl(catalog.rail(order.rail()).settlementGl(), Branch.HEAD_OFFICE, currency, order.amount()));
        orders.close(order.orderId(), Status.SETTLED, posting);
        return posting;
    }

    /**
     * Returns amount and fee to the customer by reversing the outgoing journal. When the rail contradicts an earlier settlement, that
     * settlement is reversed first.
     */
    public Posting reject(PaymentOrder order, JournalHeader header) {
        if (order.status() == Status.SETTLED) {
            post(header, reversal(order, journals.lock(order.settlementReference()).orElseThrow()));
        }
        Posting posting = post(header, reversal(order, outgoing(order)));
        orders.close(order.orderId(), Status.REJECTED, posting);
        return posting;
    }

    PostedJournal outgoing(PaymentOrder order) {
        return journals.lock(order.reference()).orElseThrow();
    }

    private JournalDraft reversal(PaymentOrder order, PostedJournal original) {
        return ledger.draft("REV").narrative("Return of " + order.orderId()).reverse(original);
    }

    private Posting post(JournalHeader header, JournalDraft draft) {
        return ledger.post(header, draft).orElseThrow();
    }
}
