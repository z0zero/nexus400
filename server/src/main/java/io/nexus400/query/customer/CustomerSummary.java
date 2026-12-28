package io.nexus400.query.customer;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.time.LocalDate;

/** A row of V_CUSTOMER. */
public record CustomerSummary(
        String cifNo,
        String branch,
        @JsonProperty("name") String customerName,
        @JsonProperty("type") String customerType,
        RiskRating riskRating,
        String status,
        LocalDate openedOn,
        int accountCount) {

    static final String COLUMNS = """
            cif_no, branch_code as branch, customer_name, customer_type, risk_rating, customer_status as status, opened_on, account_count
            """;
}
