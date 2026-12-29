package io.nexus400.api.approval;

import static io.nexus400.support.Bank.HEAD_TELLER;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertPosted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.Items;
import io.nexus400.support.SandboxTest;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionTemplate;

@SandboxTest
class ApprovalApiIT {

    private static final String APPROVALS = "/api/v1/approvals";
    private static final String APPROVAL = "/api/v1/approvals/{approvalId}";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private TransactionTemplate transaction;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private CommandResult requested(String user, Operation operation, Map<String, String> payload) {
        CommandResult request = bank.execute(user, operation, payload);
        assertThat(request.status()).as("%s", request).isEqualTo(CommandStatus.PENDING_APPROVAL);
        return request;
    }

    private String reversal(String user, String reference) {
        return requested(user, Operation.REVERSAL, Map.of("reference", reference, "reason", "Wrong account")).approvalId();
    }

    private String parameterChange() {
        return requested("ADMIN01", Operation.PARAMETER_UPDATE,
                Map.of("key", "risk.velocity.count", "value", "5", "reason", "Policy review")).approvalId();
    }

    private String rolesOf(String approvalId) {
        return String.join(",", api.get("AUDITOR01", APPROVAL, approvalId).expect(200).body().required("approverRoles").valueStream()
                .map(role -> role.stringValue()).toList());
    }

    private String storedRolesOf(String approvalId) {
        return jdbc.sql("select approver_roles from approval where approval_id = ?").param(approvalId).query(String.class).single();
    }

    @Test
    void whoDecidesSeesAllRequestsAndMakersSeeTheirOwn() {
        String tellers = reversal(TELLER, "NX40018");
        String colleagues = reversal("TELLER02", "NX40017");
        String administrators = parameterChange();

        assertThat(Items.of(api.get(HEAD_TELLER, APPROVALS).expect(200), "approvalId")).containsExactly(administrators, colleagues, tellers);
        Api.Answer own = api.get(TELLER, APPROVALS).expect(200);
        assertThat(Items.of(own, "approvalId")).containsExactly(tellers);
        assertThat(own.body().required("total").intValue()).as("the number of other requests stays hidden").isEqualTo(1);
        api.get(TELLER, APPROVAL, tellers).expect(200);
        api.get(TELLER, APPROVAL, colleagues).expectError(404, "APPROVAL_NOT_FOUND");
        api.get(HEAD_TELLER, APPROVAL, colleagues).expect(200);
        api.get(HEAD_TELLER, APPROVAL, "AP999999").expectError(404, "APPROVAL_NOT_FOUND");
        api.get("OPER01", APPROVALS).expectError(403, "FORBIDDEN");
        api.get("OPER01", APPROVAL, tellers).expectError(403, "FORBIDDEN");
    }

    @Test
    void theDetailShowsWhatWillBeDone() {
        Api.Answer request = api.get(HEAD_TELLER, APPROVAL, reversal(TELLER, "NX40018")).expect(200);
        assertThat(request.text("/summary")).isEqualTo("Reversal of NX40018 (250000.00 IDR)");
        assertThat(request.text("/payload/reference")).isEqualTo("NX40018");
        assertThat(request.text("/payload/reason")).isEqualTo("Wrong account");
        assertThat(request.text("/amount")).isEqualTo("250000.00");
        assertThat(request.body().required("checker").isNull()).isTrue();
    }

    @Test
    void decidedRequestsNameDecisionAndJournal() {
        CommandResult approved = requested(TELLER, Operation.REVERSAL, Map.of("reference", "NX40018", "reason", "Wrong account"));
        CommandResult posted = bank.approve(HEAD_TELLER, approved);
        assertPosted(posted);
        String rejected = reversal(TELLER, "NX40017");
        assertCompleted(bank.execute(HEAD_TELLER, Operation.REJECT, Map.of("approvalId", rejected, "reason", "Not needed")));
        String pending = parameterChange();

        assertThat(api.get(HEAD_TELLER, APPROVAL, approved.approvalId()).expect(200).text("/reference")).isEqualTo(posted.reference());
        Api.Answer refusal = api.get(HEAD_TELLER, APPROVAL, rejected).expect(200);
        assertThat(refusal.text("/decisionReason")).isEqualTo("Not needed");
        assertThat(refusal.text("/checker")).isEqualTo(HEAD_TELLER);
        Map.of("APPROVED", approved.approvalId(), "REJECTED", rejected, "PENDING", pending).forEach((status, approvalId) ->
                assertThat(Items.of(api.get(HEAD_TELLER, APPROVALS, request -> request.param("status", status)).expect(200), "approvalId"))
                        .containsExactly(approvalId));
        assertThat(Items.of(api.get(HEAD_TELLER, APPROVALS, request -> request.param("status", "EXPIRED")).expect(200), "approvalId"))
                .isEmpty();
        assertThat(api.get(HEAD_TELLER, APPROVALS, request -> request.param("status", "OPEN")).expectError(400, "VALIDATION_FAILED")
                .text("/error/field")).isEqualTo("status");
    }

    @Test
    void theTenthRequestIsNewerThanTheNinth() {
        List<String> requests = IntStream.rangeClosed(1, 11).mapToObj(number -> parameterChange()).toList();
        assertThat(Items.of(api.get(HEAD_TELLER, APPROVALS).expect(200), "approvalId")).containsExactlyElementsOf(requests.reversed());
    }

    /** The engine stores the roles it will accept. The answer is derived from the catalogue and has to say the same in its order. */
    @Test
    void theApproverRolesAreThoseTheEngineAccepts() {
        String ordinary = reversal(TELLER, "NX40018");
        assertThat(rolesOf(ordinary)).isEqualTo(storedRolesOf(ordinary)).isEqualTo("HEAD_TELLER,BRANCH_MANAGER,BACK_OFFICE");
        String manual = reversal("FINANCE01", manualJournal());
        assertThat(rolesOf(manual)).isEqualTo(storedRolesOf(manual)).isEqualTo("FINANCE");
        String parameter = parameterChange();
        assertThat(rolesOf(parameter)).isEqualTo(storedRolesOf(parameter)).isEqualTo("ADMIN");
    }

    /** Written by hand, so that the test does not depend on the operation that posts manual journals. */
    private String manualJournal() {
        return transaction.execute(status -> {
            long number = jdbc.sql("""
                            insert into journal (journal_no, txn_code, business_date, value_date, origin_branch, channel, maker, amount,
                                                 currency, line_count)
                            select nextval('journal_no_seq'), 'GLJ', business_date, business_date, '000', 'TELLER', 'FINANCE01', 5, 'IDR', 2
                            from business_day
                            returning journal_no
                            """).query(Long.class).single();
            jdbc.sql("""
                            insert into journal_line (journal_no, line_no, business_date, branch_code, gl_code, currency, dr_cr, amount)
                            select j.journal_no, side.no, j.business_date, '000', side.gl, 'IDR', side.dr_cr, 5
                            from journal j, (values (1, '5900', 'D'), (2, '2990', 'C')) side (no, gl, dr_cr)
                            where j.journal_no = ?
                            """).param(number).update();
            return "NX" + number;
        });
    }
}
