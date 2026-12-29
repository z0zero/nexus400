package io.nexus400.api.journal;

import io.nexus400.api.web.Paging;
import io.nexus400.core.command.UserContext;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.query.PageResult;
import io.nexus400.query.journal.JournalDetail;
import io.nexus400.query.journal.JournalFilter;
import io.nexus400.query.journal.JournalQueries;
import io.nexus400.query.journal.JournalSummary;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/journals")
class JournalController {

    private final JournalQueries journals;

    JournalController(JournalQueries journals) {
        this.journals = journals;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('journal:read')")
    PageResult<JournalSummary> search(@Valid JournalFilter filter, @Valid Paging paging) {
        return journals.search(filter, paging.request());
    }

    @GetMapping("/{reference}")
    @PreAuthorize("hasAuthority('journal:read')")
    JournalDetail journal(@PathVariable String reference, @AuthenticationPrincipal UserContext user) {
        return journals.find(reference, user.role().permits("risk:read")).orElseThrow(() -> new NxException(ErrorCode.JOURNAL_NOT_FOUND));
    }
}
