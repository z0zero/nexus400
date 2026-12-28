package io.nexus400.query.account;

import io.nexus400.query.CodePatterns;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * Search criteria. Absent ones are null.
 *
 * @param query start of the account or CIF number or part of the customer name
 */
public record AccountFilter(
        @Size(max = CodePatterns.MAX_TEXT) @Pattern(regexp = CodePatterns.TEXT) String query,
        @Pattern(regexp = CodePatterns.BRANCH) String branch,
        @Pattern(regexp = CodePatterns.PRODUCT) String product,
        AccountStatus status) {
}
