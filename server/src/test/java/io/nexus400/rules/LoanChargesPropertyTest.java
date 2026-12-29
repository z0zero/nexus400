package io.nexus400.rules;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
import io.nexus400.rules.LoanCharges.Payoff;
import io.nexus400.rules.LoanCharges.Position;
import io.nexus400.rules.RepaymentPlan.Line;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import net.jqwik.api.ForAll;
import net.jqwik.api.Property;
import net.jqwik.api.constraints.BigRange;
import net.jqwik.api.constraints.IntRange;
import net.jqwik.api.constraints.Scale;

/** Loans of twelve months of which the first instalments fell due on their dates and none was paid. */
class LoanChargesPropertyTest {

    private static final Currency RUPIAH = new Currency("IDR", "Rupiah", 0, "Rp", true);
    private static final BigDecimal RATE = new BigDecimal("12");
    private static final LoanCharges CHARGES = new LoanCharges(RATE, new BigDecimal("5"), RUPIAH);
    private static final LocalDate START = LocalDate.of(2026, 1, 30);

    private static List<Position> plan(BigDecimal principal, int due) {
        return RepaymentPlan.annuity(principal, RATE, 12, START, RUPIAH).lines().stream()
                .map(line -> new Position(line.dueDate(), line.principal(), line.interest(), recognised(line, due), false)).toList();
    }

    private static LocalDate recognised(Line line, int due) {
        return line.number() <= due ? line.dueDate() : null;
    }

    @Property
    void onADueDateOnlyInterestThatIsDueAndPenaltiesComeOnTop(
            @ForAll @BigRange(min = "1000000", max = "500000000") @Scale(0) BigDecimal principal,
            @ForAll @IntRange(min = 1, max = 12) int due) {
        List<Position> plan = plan(principal, due);
        Payoff payoff = CHARGES.payoff(principal, START, plan, plan.get(due - 1).dueDate());
        assertThat(payoff.accruedInterest()).isZero();
        assertThat(payoff.interestDue()).isEqualByComparingTo(
                plan.subList(0, due).stream().map(Position::interest).reduce(BigDecimal.ZERO, BigDecimal::add));
        assertThat(payoff.penalty().signum()).isEqualTo(due == 1 ? 0 : 1);
        assertThat(payoff.total()).isEqualByComparingTo(principal.add(payoff.interestDue()).add(payoff.penalty()));
    }

    @Property
    void waitingNeverMakesAPayoffCheaper(@ForAll @BigRange(min = "1000000", max = "500000000") @Scale(0) BigDecimal principal,
            @ForAll @IntRange(max = 12) int due, @ForAll @IntRange(max = 400) int days) {
        List<Position> plan = plan(principal, due);
        LocalDate date = (due == 0 ? START : plan.get(due - 1).dueDate()).plusDays(days);
        Payoff today = CHARGES.payoff(principal, START, plan, date);
        assertThat(CHARGES.payoff(principal, START, plan, date.plusDays(1)).total()).isGreaterThanOrEqualTo(today.total());
        assertThat(Money.fitsPostingScale(today.total(), RUPIAH)).isTrue();
    }
}
