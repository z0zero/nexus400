package io.nexus400.api.approval;

import io.nexus400.api.web.Paging;
import io.nexus400.core.command.UserContext;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.query.PageResult;
import io.nexus400.query.approval.Approval;
import io.nexus400.query.approval.ApprovalDetail;
import io.nexus400.query.approval.ApprovalQueries;
import io.nexus400.query.approval.ApprovalStatus;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Who decides on requests sees all of them. Everybody else follows only their own. */
@RestController
@RequestMapping("/api/v1/approvals")
class ApprovalController {

    private static final String READ_ALL = "approval:read";
    private static final String READ_ALL_OR_OWN = "hasAnyAuthority('approval:read', 'journal:read')";

    private final ApprovalQueries approvals;

    ApprovalController(ApprovalQueries approvals) {
        this.approvals = approvals;
    }

    @GetMapping
    @PreAuthorize(READ_ALL_OR_OWN)
    PageResult<Approval> search(@RequestParam(required = false) ApprovalStatus status, @Valid Paging paging,
            @AuthenticationPrincipal UserContext user) {
        return approvals.search(status, user.role().permits(READ_ALL) ? null : user.userId(), paging.request());
    }

    /** A request of somebody else is reported as not found, so nobody can probe which requests exist. */
    @GetMapping("/{approvalId}")
    @PreAuthorize(READ_ALL_OR_OWN)
    ApprovalDetail approval(@PathVariable String approvalId, @AuthenticationPrincipal UserContext user) {
        return approvals.find(approvalId)
                .filter(found -> user.role().permits(READ_ALL) || found.approval().maker().equals(user.userId()))
                .orElseThrow(() -> new NxException(ErrorCode.APPROVAL_NOT_FOUND));
    }
}
