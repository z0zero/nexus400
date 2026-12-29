package io.nexus400.parity;

import java.util.List;
import java.util.Map;

/** Comparable outcome of a scenario, as defined by contracts/schema/normalised-state.schema.json. Money is plain text. */
public record NormalisedState(String scenario, Engine engine, List<Step> steps, List<Journal> journals, List<Account> accounts,
        Map<String, String> gl, List<TermDeposit> termDeposits, List<Loan> loans, List<Batch> batches, OpenItems openItems, Day day) {

    public record Engine(String provenance, String name, String version) {
    }

    /** Outcome of one step. */
    public sealed interface Step permits Outcome, Counts {
    }

    /**
     * @param businessDate the date of the envelope
     * @param auditDate the date of the audit record
     * @param journal label of the journal the result refers to, or null
     * @param result names of the result fields in ascending order, or null without a result
     */
    public record Outcome(String id, String status, String error, String field, boolean replayed, String businessDate, String auditDate,
            String journal, List<String> result) implements Step {
    }

    /** @param counts how often a repeated command ended in which way, see {@link ScenarioRunner} */
    public record Counts(String id, Map<String, Integer> counts) implements Step {
    }

    public record Journal(String label, String txnCode, String businessDate, String originBranch, String narrative, String reversalOf,
            List<Line> lines) {
    }

    public record Line(String branch, String gl, String accountNo, String currency, String drCr, String amount) {
    }

    public record Account(String accountNo, String currency, String ledger, String available, String status, String restriction,
            String accruedInterest, String accruedPosted) {
    }

    public record TermDeposit(String accountNo, String status, String principal, String rate, String startDate, String maturityDate,
            String instruction) {
    }

    /** @param instalments number:status:dueDate:principal:interest */
    public record Loan(String accountNo, String status, String payment, List<String> instalments) {
    }

    /** @param steps name:status:itemCount:journalCount */
    public record Batch(String kind, String businessDate, String status, int attempts, List<String> steps) {
    }

    public record OpenItems(List<String> approvals, List<String> exceptions, List<String> suspense, List<String> orders,
            List<String> riskFlags, List<String> holds, List<String> tills) {
    }

    public record Day(String businessDate, String state) {
    }
}
