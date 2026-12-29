package io.nexus400.reference.engine;

import java.math.BigDecimal;
import java.util.List;

/**
 * What a checker decides on and who that may be.
 *
 * @param amount the amount compared with authorities, or null when the operation has none
 * @param tillId the session the effect moves cash in, or null
 * @param overTillAuthority the outcome of the policy TILL_DIFFERENCE; false for every other policy
 * @param approverRoles roles that may decide this request, or null for those of the operation catalogue
 * @param barredChecker a person who may not decide although somebody else made the request, or null
 */
public record ApprovalTerms(String originBranch, BigDecimal amount, String currency, String summary, String tillId,
        boolean overTillAuthority, List<String> approverRoles, String barredChecker) {

    public ApprovalTerms(String originBranch, BigDecimal amount, String currency, String summary) {
        this(originBranch, amount, currency, summary, null, false, null, null);
    }

    public static ApprovalTerms withoutAmount(String originBranch, String summary) {
        return new ApprovalTerms(originBranch, null, null, summary);
    }

    public ApprovalTerms inTill(String session) {
        return new ApprovalTerms(originBranch, amount, currency, summary, session, overTillAuthority, approverRoles, barredChecker);
    }

    public ApprovalTerms overTillAuthority(boolean exceeded) {
        return new ApprovalTerms(originBranch, amount, currency, summary, tillId, exceeded, approverRoles, barredChecker);
    }

    public ApprovalTerms decidedBy(List<String> roles) {
        return new ApprovalTerms(originBranch, amount, currency, summary, tillId, overTillAuthority, roles, barredChecker);
    }

    public ApprovalTerms notDecidedBy(String userId) {
        return new ApprovalTerms(originBranch, amount, currency, summary, tillId, overTillAuthority, approverRoles, userId);
    }
}
