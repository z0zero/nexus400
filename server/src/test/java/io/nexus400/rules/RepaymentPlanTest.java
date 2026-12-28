package io.nexus400.rules;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.money.Currency;
import io.nexus400.rules.RepaymentPlan.Line;
import java.math.BigDecimal;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class RepaymentPlanTest {

    private static final Currency RUPIAH = new Currency("IDR", "Rupiah", 0, "Rp", true);
    private static final LocalDate START = LocalDate.of(2026, 1, 30);

    private static RepaymentPlan plan(String principal, String rate, int months) {
        return RepaymentPlan.annuity(new BigDecimal(principal), new BigDecimal(rate), months, START, RUPIAH);
    }

    /** One percent a month: 1.01^3 = 1.030301, so the payment is 6000000 * 0.01 * 1.030301 / 0.030301 = 2040132.67. */
    @Test
    void theLastInstalmentTakesTheRemainingPrincipal() {
        RepaymentPlan plan = plan("6000000.00", "12", 3);
        assertThat(plan.payment()).isEqualTo("2040133.00");
        assertThat(plan.lines()).containsExactly(
                new Line(1, LocalDate.of(2026, 2, 28), new BigDecimal("1980133.00"), new BigDecimal("60000.00")),
                new Line(2, LocalDate.of(2026, 3, 30), new BigDecimal("1999934.00"), new BigDecimal("40199.00")),
                new Line(3, LocalDate.of(2026, 4, 30), new BigDecimal("2019933.00"), new BigDecimal("20199.00")));
    }

    @ParameterizedTest
    @CsvSource({
        "12000000.00, 12, 12, 1066185.00",
        "50000000.00, 12, 12, 4442439.00",
        "300000000.00, 12, 12, 26654637.00",
        "147030000.00, 12, 3, 49993451.00",
        "50000000.00, 12, 3, 17001106.00"
    })
    void thePaymentIsRoundedOnce(String principal, String rate, int months, String payment) {
        assertThat(plan(principal, rate, months).payment()).isEqualTo(payment);
    }

    @Test
    void aLoanWithoutInterestIsDividedEvenly() {
        RepaymentPlan plan = plan("1000000.00", "0", 3);
        assertThat(plan.payment()).isEqualTo("333333.00");
        assertThat(plan.lines()).extracting(Line::principal)
                .containsExactly(new BigDecimal("333333.00"), new BigDecimal("333333.00"), new BigDecimal("333334.00"));
        assertThat(plan.lines()).extracting(Line::interest).allSatisfy(interest -> assertThat(interest).isZero());
    }
}
