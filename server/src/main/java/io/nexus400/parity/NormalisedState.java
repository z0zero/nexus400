package io.nexus400.parity;

import java.util.List;
import java.util.Map;

/** Comparable outcome of a scenario, as defined by contracts/schema/normalised-state.schema.json. Money is plain text. */
public record NormalisedState(String scenario, Engine engine, List<Step> steps, List<Journal> journals, List<Account> accounts,
        Map<String, String> gl, List<TermDeposit> termDeposits, List<Loan> loans, OpenItems openItems, Day day) {

    public record Engine(String provenance, String name, String version) {
    }

    /** Outcome of one step. */
    public sealed interface Step permits Outcome, Counts {
    }

    /** @param journal label of the journal the result refers to, or null */
    public record Outcome(String id, String status, String error, boolean replayed, String journal) implements Step {
    }

    /** @param counts how often a repeated command ended in which way, see {@link ScenarioRunner} */
    public record Counts(String id, Map<String, Integer> counts) implements Step {
    }

    public record Journal(String label, String txnCode, String businessDate, String originBranch, String reversalOf, List<Line> lines) {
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

    public record OpenItems(List<String> approvals, List<String> exceptions, List<String> suspense, List<String> orders,
            List<String> riskFlags, List<String> holds, List<String> tills) {
    }

    public record Day(String businessDate, String state) {
    }
}
