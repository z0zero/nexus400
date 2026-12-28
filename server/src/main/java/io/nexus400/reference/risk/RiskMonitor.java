package io.nexus400.reference.risk;

import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.ledger.PostingInspector;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** Applies every registered risk rule to a posting and stores at most one flag per rule and journal. */
@Component
class RiskMonitor implements PostingInspector {

    private final List<RiskRule> rules;
    private final JdbcClient jdbc;

    RiskMonitor(List<RiskRule> rules, JdbcClient jdbc) {
        this.rules = rules.stream().sorted(Comparator.comparing(RiskRule::code)).toList();
        this.jdbc = jdbc;
    }

    @Override
    public List<String> inspect(Posting posting) {
        return rules.stream().flatMap(rule -> flag(rule, posting).stream()).toList();
    }

    private Optional<String> flag(RiskRule rule, Posting posting) {
        return rule.evaluate(posting).map(found -> jdbc.sql("""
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
