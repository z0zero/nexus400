package io.nexus400.reference.ledger;

import static java.util.stream.Collectors.groupingBy;
import static java.util.stream.Collectors.reducing;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.CatalogLoader;
import java.math.BigDecimal;
import java.util.List;
import java.util.function.Function;
import net.jqwik.api.Arbitraries;
import net.jqwik.api.Arbitrary;
import net.jqwik.api.ForAll;
import net.jqwik.api.From;
import net.jqwik.api.Property;
import net.jqwik.api.Provide;
import net.jqwik.api.constraints.BigRange;
import net.jqwik.api.constraints.Scale;
import net.jqwik.api.constraints.Size;

/** Whatever customers, branches and fees take part, every branch and every currency of a journal balances. */
class JournalBalancePropertyTest {

    private static final Catalog CATALOG = CatalogLoader.load();

    @Provide
    Arbitrary<Account> accounts() {
        return Arbitraries.of("001", "002", "003").flatMap(branch -> Arbitraries.integers().between(1, 50)
                .map(number -> JournalDraftTest.savings(branch + "400" + "%06d".formatted(number), "IDR")));
    }

    @Property
    void oneSourceAndManyTargetsStayBalanced(@ForAll("accounts") Account source,
            @ForAll @Size(min = 1, max = 8) List<@From("accounts") Account> targets,
            @ForAll @BigRange(min = "1", max = "99999999") @Scale(0) BigDecimal amount,
            @ForAll @BigRange(min = "0", max = "9999") @Scale(0) BigDecimal fee) {
        JournalDraft draft = new JournalDraft(CATALOG, "PAY").debit(source, amount.multiply(BigDecimal.valueOf(targets.size())));
        targets.forEach(target -> draft.credit(target, amount));
        List<JournalLine> lines = draft.fee(source, fee).complete();

        assertBalanced(lines, JournalLine::currency);
        assertBalanced(lines, line -> line.branch() + line.currency());
        assertThat(lines).allSatisfy(line -> assertThat(line.amount()).isPositive());
        assertBalanced(lines.stream().filter(line -> line.gl().equals(Gl.INTER_BRANCH)).toList(), JournalLine::currency);
    }

    private static void assertBalanced(List<JournalLine> lines, Function<JournalLine, String> group) {
        assertThat(lines.stream().collect(groupingBy(group, reducing(BigDecimal.ZERO, JournalLine::signed, BigDecimal::add))))
                .allSatisfy((key, net) -> assertThat(net).as(key).isZero());
    }
}
