package io.nexus400.reference.engine;

import io.nexus400.core.catalog.Branch;
import io.nexus400.core.command.Channel;
import io.nexus400.core.command.Operation;
import io.nexus400.core.command.UserContext;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.ledger.JournalHeader;
import java.time.LocalDate;

/**
 * Who asks for what, on which business date.
 *
 * @param checker the approving user while an approved request is executed, otherwise null
 * @param requestKey the key of the maker's request, also while a checker executes it
 * @param tillId the session named by an approved request, otherwise null
 */
public record CommandContext(Operation operation, UserContext maker, UserContext checker, Channel channel, String requestKey,
        String approvalId, String tillId, String correlationId, LocalDate businessDate) {

    /** Branch-scoped makers always originate at their own branch, bank-scoped ones at the branch of the debited account. */
    public String originBranch(String debitedAccountBranch) {
        if (maker.role().branchScoped()) {
            return maker.branch();
        }
        return debitedAccountBranch == null ? Branch.HEAD_OFFICE : debitedAccountBranch;
    }

    /** The branch rule of account services: branch-scoped makers serve accounts of their own branch only. */
    public void requireBranch(String branch, String field) {
        if (!maker.mayActFor(branch)) {
            throw new NxException(ErrorCode.BRANCH_SCOPE, field, "The record belongs to branch " + branch + ".");
        }
    }

    /** Customer files and new accounts belong to the branch of the user who creates them, bank-wide roles included. */
    public void requireOwnBranch(String branch, String field) {
        if (!maker.branch().equals(branch)) {
            throw new NxException(ErrorCode.BRANCH_SCOPE, field, "Your branch is " + maker.branch() + ".");
        }
    }

    public JournalHeader journalHeader(String originBranch) {
        return new JournalHeader(businessDate, originBranch, channel, maker.userId(), checker == null ? null : checker.userId(),
                requestKey, approvalId, correlationId);
    }
}
