package io.nexus400.parity;

import io.nexus400.parity.NormalisedState.Account;
import io.nexus400.parity.NormalisedState.Counts;
import io.nexus400.parity.NormalisedState.Outcome;
import io.nexus400.parity.Scenario.Anchors;
import io.nexus400.parity.Scenario.Expectation;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;

/** Compares a recorded run with what its scenario states by hand, independent of any other engine. */
final class ScenarioChecks {

    private final List<String> problems = new ArrayList<>();

    static List<String> problems(Scenario scenario, NormalisedState document) {
        ScenarioChecks checks = new ScenarioChecks();
        for (int index = 0; index < scenario.steps().size(); index++) {
            checks.step(scenario.steps().get(index).expect(), document.steps().get(index));
        }
        checks.anchors(scenario.anchors(), document);
        return checks.problems;
    }

    private void step(Expectation expected, NormalisedState.Step actual) {
        switch (actual) {
            case Outcome outcome -> {
                compare(outcome.id() + " status", expected.status(), outcome.status());
                compare(outcome.id() + " error", expected.error(), outcome.error());
                compare(outcome.id() + " replayed", expected.replayed(), outcome.replayed());
            }
            case Counts counts -> compare(counts.id() + " counts", expected.counts(), counts.counts());
        }
    }

    private void anchors(Anchors anchors, NormalisedState document) {
        Map<String, String> ledger = document.accounts().stream().collect(Collectors.toMap(Account::accountNo, Account::ledger));
        anchors.ledger().forEach((accountNo, balance) -> compare("anchor ledger " + accountNo, balance, ledger.get(accountNo)));
        anchors.gl().forEach((position, net) -> compare("anchor gl " + position, net, document.gl().getOrDefault(position, "0.00")));
        if (anchors.journalCount() != null) {
            compare("anchor journalCount", anchors.journalCount(), document.journals().size());
        }
    }

    private void compare(String what, Object expected, Object actual) {
        if (!Objects.equals(expected, actual)) {
            problems.add(what + ": expected " + expected + ", got " + actual);
        }
    }
}
