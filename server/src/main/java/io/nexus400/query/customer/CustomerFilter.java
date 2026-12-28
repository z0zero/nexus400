package io.nexus400.query.customer;

import io.nexus400.query.CodePatterns;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * Search criteria. Absent ones are null.
 *
 * @param query start of the CIF number or part of the name
 */
public record CustomerFilter(
        @Size(max = CodePatterns.MAX_TEXT) @Pattern(regexp = CodePatterns.TEXT) String query,
        @Pattern(regexp = CodePatterns.BRANCH) String branch,
        RiskRating risk) {
}
