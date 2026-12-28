package io.nexus400.reference.risk;

import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.ledger.PostingInspector;
import io.nexus400.reference.parameter.ParameterStore;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** Applies every registered risk rule to a posting and stores at most one flag per rule and journal. */
@Component
class RiskMonitor implements PostingInspector {

    private final List<RiskRule> rules;
    private final ParameterStore parameters;
    private final JdbcClient jdbc;

    RiskMonitor(List<RiskRule> rules, ParameterStore parameters, JdbcClient jdbc) {
        this.rules = rules.stream().sorted(Comparator.comparing(RiskRule::code)).toList();
        this.parameters = parameters;
        this.jdbc = jdbc;
    }

    @Override
    public List<String> inspect(Posting posting) {
        Thresholds thresholds = Thresholds.of(parameters.all());
        return rules.stream().flatMap(rule -> flag(rule, posting, thresholds).stream()).toList();
    }

    private Optional<String> flag(RiskRule rule, Posting posting, Thresholds thresholds) {
        return rule.evaluate(posting, thresholds).map(found -> jdbc.sql("""
                        insert into risk_flag (rule_code, journal_no, account_no, cif_no, amount, business_date, detail)
                        values (?, ?, ?, ?, ?, ?, ?)
                        returning flag_id
                        """)
                .params(rule.code(), posting.journalNo(), found.accountNo(), found.cifNo(), found.amount(),
                        posting.header().businessDate(), found.detail())
                .query(String.class)
                .single());
    }
}
