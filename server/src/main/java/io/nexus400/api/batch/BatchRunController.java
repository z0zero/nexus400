package io.nexus400.api.batch;

import io.nexus400.api.web.Paging;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.query.PageResult;
import io.nexus400.query.batch.BatchRun;
import io.nexus400.query.batch.BatchRunDetail;
import io.nexus400.query.batch.BatchRunQueries;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/batch/runs")
class BatchRunController {

    private final BatchRunQueries runs;

    BatchRunController(BatchRunQueries runs) {
        this.runs = runs;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('batch:read')")
    PageResult<BatchRun> list(@Valid Paging paging) {
        return runs.list(paging.request());
    }

    @GetMapping("/{runId}")
    @PreAuthorize("hasAuthority('batch:read')")
    BatchRunDetail run(@PathVariable String runId) {
        return runs.find(runId).orElseThrow(() -> new NxException(ErrorCode.NOT_FOUND));
    }
}
