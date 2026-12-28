package io.nexus400.reference.cash;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.JournalLine;
import java.math.BigDecimal;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Cash of a branch that is in no till, which is the balance of GL 1010. Whoever takes cash out locks the branch first. */
@Repository
public class Vault {

    private record Position(String branch, String currency) {
    }

    private final JdbcClient jdbc;

    Vault(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Take this lock before any till or account. */
    void lock(String branch) {
        lock(Set.of(branch));
    }

    /** Locks the vaults in which the lines move cash. */
    public void lock(List<JournalLine> lines) {
        lock(vaultLines(lines).map(JournalLine::branch).collect(Collectors.toSet()));
    }

    private void lock(Set<String> branches) {
        if (!branches.isEmpty()) {
            jdbc.sql("select code from branch where code in (:branches) order by code for no key update")
                    .param("branches", branches)
                    .query(String.class)
                    .list();
        }
    }

    /** Refuses lines that together take more out of a vault than it holds. Lines on other GLs do not matter. */
    public void requireCash(List<JournalLine> lines, String field) {
        Map<Position, BigDecimal> taken = new HashMap<>();
        vaultLines(lines).forEach(line ->
                taken.merge(new Position(line.branch(), line.currency()), line.signed().negate(), BigDecimal::add));
        taken.forEach((position, amount) -> requireCash(position.branch(), position.currency(), amount, field));
    }

    void requireCash(String branch, String currency, BigDecimal needed, String field) {
        if (needed.signum() > 0 && cash(branch, currency).compareTo(needed) < 0) {
            throw NxException.onField(ErrorCode.VAULT_INSUFFICIENT_CASH, field);
        }
    }

    private BigDecimal cash(String branch, String currency) {
        return jdbc.sql("""
                        select coalesce(sum(case dr_cr when 'D' then amount else -amount end), 0)
                        from journal_line
                        where gl_code = '1010' and branch_code = ? and currency = ?
                        """)
                .params(branch, currency)
                .query(BigDecimal.class)
                .single();
    }

    private static Stream<JournalLine> vaultLines(List<JournalLine> lines) {
        return lines.stream().filter(line -> Gl.VAULT_CASH.equals(line.gl()));
    }
}
