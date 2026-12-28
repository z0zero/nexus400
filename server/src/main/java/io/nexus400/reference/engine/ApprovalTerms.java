package io.nexus400.reference.engine;

import java.math.BigDecimal;

/**
 * What a checker decides on.
 *
 * @param amount the amount compared with authorities, or null when the operation has none
 */
public record ApprovalTerms(String originBranch, BigDecimal amount, String currency, String summary) {

    public static ApprovalTerms withoutAmount(String originBranch, String summary) {
        return new ApprovalTerms(originBranch, null, null, summary);
    }
}
