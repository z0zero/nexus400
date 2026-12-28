package io.nexus400.rules;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
import io.nexus400.rules.RepaymentPlan.Line;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import net.jqwik.api.ForAll;
import net.jqwik.api.Property;
import net.jqwik.api.constraints.BigRange;
import net.jqwik.api.constraints.IntRange;
import net.jqwik.api.constraints.Scale;
import net.jqwik.time.api.constraints.DateRange;

/** Holds for every loan the product allows, and for rates the catalogue may get later. */
class RepaymentPlanPropertyTest {

    private static final Currency RUPIAH = new Currency("IDR", "Rupiah", 0, "Rp", true);

    @Property
    void thePrincipalIsRepaidExactly(@ForAll @BigRange(min = "1000000", max = "500000000") @Scale(0) BigDecimal principal,
            @ForAll @BigRange(min = "0", max = "36") @Scale(6) BigDecimal rate, @ForAll @IntRange(min = 1, max = 60) int months) {
        List<Line> lines = RepaymentPlan.annuity(principal, rate, months, LocalDate.of(2026, 1, 30), RUPIAH).lines();
        assertThat(lines).hasSize(months).allSatisfy(line -> {
            assertThat(line.principal()).isPositive();
            assertThat(line.interest()).isNotNegative();
            assertThat(Money.fitsPostingScale(line.interest(), RUPIAH)).isTrue();
        });
        assertThat(lines.stream().map(Line::principal).reduce(BigDecimal.ZERO, BigDecimal::add)).isEqualByComparingTo(principal);
    }

    /**
     * Payment and interest are each rounded by at most half a rupiah a month and the error bears interest: at 15 % that is below
     * ((1.0125^60 - 1) / 0.0125) = 89 rupiah after 60 months. Rates near zero are left out, because the contract keeps twelve
     * decimals of the growth factor and too few of them are significant there.
     */
    @Property
    void allPaymentsAreEqualAndTheLastOneIsClose(@ForAll @BigRange(min = "1000000", max = "500000000") @Scale(0) BigDecimal principal,
            @ForAll @BigRange(min = "1", max = "15") @Scale(6) BigDecimal rate, @ForAll @IntRange(min = 1, max = 60) int months) {
        RepaymentPlan plan = RepaymentPlan.annuity(principal, rate, months, LocalDate.of(2026, 1, 30), RUPIAH);
        List<BigDecimal> paid = plan.lines().stream().map(line -> line.principal().add(line.interest())).toList();
        assertThat(paid.subList(0, months - 1)).allSatisfy(amount -> assertThat(amount).isEqualByComparingTo(plan.payment()));
        assertThat(paid.getLast().subtract(plan.payment()).abs()).isLessThanOrEqualTo(BigDecimal.valueOf(89));
    }

    @Property
    void dueDatesAreOneMonthApartAndKeepTheDayOfTheStart(
            @ForAll @DateRange(min = "2024-01-01", max = "2032-12-31") LocalDate start, @ForAll @IntRange(min = 1, max = 60) int months) {
        List<Line> lines = RepaymentPlan.annuity(BigDecimal.valueOf(1_000_000), BigDecimal.valueOf(12), months, start, RUPIAH).lines();
        assertThat(lines).allSatisfy(line -> {
            assertThat(line.dueDate().withDayOfMonth(1)).isEqualTo(start.withDayOfMonth(1).plusMonths(line.number()));
            assertThat(line.dueDate().getDayOfMonth()).isEqualTo(Math.min(start.getDayOfMonth(), line.dueDate().lengthOfMonth()));
        });
    }
}
