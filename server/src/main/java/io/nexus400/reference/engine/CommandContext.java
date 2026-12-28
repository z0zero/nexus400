package io.nexus400.reference.engine;

import io.nexus400.core.catalog.Branch;
import io.nexus400.core.command.Channel;
import io.nexus400.core.command.Operation;
import io.nexus400.core.command.UserContext;
import io.nexus400.reference.ledger.JournalHeader;
import java.time.LocalDate;

/**
 * Who asks for what, on which business date.
 *
 * @param checker the approving user while an approved request is executed, otherwise null
 * @param requestKey the key of the maker's request, also while a checker executes it
 */
public record CommandContext(Operation operation, UserContext maker, UserContext checker, Channel channel, String requestKey,
        String approvalId, String correlationId, LocalDate businessDate) {

    /** Branch-scoped makers always originate at their own branch, bank-scoped ones at the branch of the debited account. */
    public String originBranch(String debitedAccountBranch) {
        if (maker.role().branchScoped()) {
            return maker.branch();
        }
        return debitedAccountBranch == null ? Branch.HEAD_OFFICE : debitedAccountBranch;
    }

    public JournalHeader journalHeader(String originBranch) {
        return new JournalHeader(businessDate, originBranch, channel, maker.userId(), checker == null ? null : checker.userId(),
                requestKey, approvalId, correlationId);
    }
}
