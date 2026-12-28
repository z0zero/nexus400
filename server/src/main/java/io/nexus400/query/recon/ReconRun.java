package io.nexus400.query.recon;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonUnwrapped;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

/** A reconciliation run with its checks in the order in which they ran. */
public record ReconRun(@JsonUnwrapped Outcome outcome, List<Check> checks) {

    /** A row of V_RECON_RUN. */
    public record Outcome(String reconId, LocalDate businessDate, LocalDateTime runAt, String triggeredBy,
            @JsonProperty("result") String overallResult) {

        static final String COLUMNS = "recon_id, business_date, run_at, triggered_by, overall_result";
    }

    /** A row of V_RECON_CHECK. The difference is absolute. */
    public record Check(@JsonIgnore String reconId, int checkNo, @JsonProperty("check") String checkCode,
            @JsonProperty("result") String checkResult, BigDecimal difference, String detail) {

        static final String COLUMNS = "recon_id, check_no, check_code, check_result, difference, detail";
    }
}
