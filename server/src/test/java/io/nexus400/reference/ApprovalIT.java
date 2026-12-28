package io.nexus400.reference;

import static io.nexus400.support.Bank.HEAD_TELLER;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

@SandboxTest
class ApprovalIT {

    private static final String RICH = "003410000001";

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private String requestReversal(String maker) {
        CommandResult request = bank.execute(maker, Operation.REVERSAL, Map.of("reference", "NX40013", "reason", "Customer correction"));
        assertThat(request.status()).as("%s", request).isEqualTo(CommandStatus.PENDING_APPROVAL);
        return request.approvalId();
    }

    private CommandResult approve(String checker, String approvalId) {
        return bank.execute(checker, Operation.APPROVE, Map.of("approvalId", approvalId));
    }

    @Test
    void nobodyApprovesTheirOwnRequest() {
        String approvalId = requestReversal(HEAD_TELLER);
        assertRefused(approve(HEAD_TELLER, approvalId), ErrorCode.SELF_APPROVAL_FORBIDDEN);
        assertPosted(approve("HEADTLR02", approvalId));
    }

    @Test
    void anApprovalNeedsPermissionBranchAndAPendingRequest() {
        String approvalId = requestReversal(TELLER);
        assertRefused(approve("TELLER02", approvalId), ErrorCode.FORBIDDEN);
        assertRefused(approve("HEADTLR21", approvalId), ErrorCode.BRANCH_SCOPE);
        assertRefused(approve(HEAD_TELLER, "AP999"), ErrorCode.APPROVAL_NOT_FOUND);
        CommandResult rejected = bank.execute(HEAD_TELLER, Operation.REJECT, Map.of("approvalId", approvalId, "reason", "No document"));
        assertThat(rejected.status()).isEqualTo(CommandStatus.COMPLETED);
        assertRefused(approve(HEAD_TELLER, approvalId), ErrorCode.APPROVAL_NOT_PENDING);
        assertThat(bank.count("journal")).isEqualTo(18);
    }

    @Test
    void aTransferAboveTheMakersAuthorityWaitsForSomeoneWithEnough() {
        CommandResult request = bank.execute("TELLER31", Operation.TRANSFER_INTERNAL,
                Bank.transferPayload(RICH, "003400000001", "300000000.00"));
        assertThat(request.status()).as("%s", request).isEqualTo(CommandStatus.PENDING_APPROVAL);
        assertRefused(approve("HEADTLR31", request.approvalId()), ErrorCode.AUTHORITY_INSUFFICIENT);

        CommandResult approved = approve("BRMGR31", request.approvalId());
        assertPosted(approved);
        assertThat(jdbc.sql("select maker || '/' || checker || '/' || approval_id from journal where reference = ?")
                .param(approved.reference()).query(String.class).single()).isEqualTo("TELLER31/BRMGR31/" + request.approvalId());
        bank.assertReconciled();
    }

    @Test
    void twoCheckersAtTheSameTimePostOnce() throws Exception {
        String approvalId = requestReversal(TELLER);
        List<String> checkers = List.of(HEAD_TELLER, "HEADTLR02", "BRMGR01", "BACKOFC01");
        List<CommandResult> results = Together.run(checkers.size(), index -> approve(checkers.get(index), approvalId));
        assertThat(results.stream().filter(result -> result.status() == CommandStatus.POSTED)).hasSize(1);
        assertThat(results.stream().filter(result -> result.error() != null))
                .allSatisfy(result -> assertThat(result.error().code()).isEqualTo(ErrorCode.APPROVAL_NOT_PENDING));
        assertThat(bank.count("journal")).isEqualTo(19);
    }
}
