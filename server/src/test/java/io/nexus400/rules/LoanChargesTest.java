package io.nexus400.rules;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.money.Currency;
import io.nexus400.rules.LoanCharges.Payoff;
import io.nexus400.rules.LoanCharges.Position;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** The loan of the seed: 12,000,000 at 12 % from 2 January 2026, shortened to its first two and its remaining principal. */
class LoanChargesTest {

    private static final LoanCharges CHARGES = new LoanCharges(new BigDecimal("12"), new BigDecimal("5"),
            new Currency("IDR", "Rupiah", 0, "Rp", true));
    private static final LocalDate START = LocalDate.of(2026, 1, 2);
    private static final LocalDate FIRST_DUE = LocalDate.of(2026, 2, 2);
    private static final LocalDate SECOND_DUE = LocalDate.of(2026, 3, 2);

    private static final Position FIRST = instalment(FIRST_DUE, "946185.00", "120000.00");
    private static final Position SECOND = instalment(SECOND_DUE, "955647.00", "110538.00");
    private static final Position REST = instalment(LocalDate.of(2026, 4, 2), "10098168.00", "100982.00");

    private static Position instalment(LocalDate dueDate, String principal, String interest) {
        return new Position(dueDate, new BigDecimal(principal), new BigDecimal(interest), null, false);
    }

    private static Position recognised(Position scheduled, boolean paid) {
        return new Position(scheduled.dueDate(), scheduled.principal(), scheduled.interest(), scheduled.dueDate(), paid);
    }

    private static BigDecimal amount(String text) {
        return new BigDecimal(text);
    }

    /** 1066185 * 5 / 36500 = 146.05 a day. */
    @ParameterizedTest
    @CsvSource({"0, 0.00", "1, 146.00", "2, 292.00", "3, 438.00", "28, 4089.00"})
    void aPenaltyGrowsWithEveryDaySinceRecognition(int days, String penalty) {
        assertThat(CHARGES.penalty(amount("1066185.00"), FIRST_DUE, FIRST_DUE.plusDays(days))).isEqualTo(penalty);
    }

    /** 12000000 * 12 * 363 / 36500 = 1432109.59. */
    @Test
    void beforeTheFirstDueDateInterestCountsFromTheStart() {
        Payoff payoff = CHARGES.payoff(amount("12000000.00"), START, List.of(FIRST, SECOND, REST), LocalDate.of(2026, 12, 31));
        assertThat(payoff).isEqualTo(new Payoff(amount("12000000.00"), amount("0.00"), amount("1432110.00"), amount("0.00")));
        assertThat(payoff.total()).isEqualTo("13432110.00");
    }

    /** 11053815 * 12 / 36500 = 3634.13. */
    @Test
    void afterAPaymentInterestCountsFromItsDueDate() {
        Payoff payoff = CHARGES.payoff(amount("11053815.00"), START, List.of(recognised(FIRST, true), SECOND, REST), FIRST_DUE.plusDays(1));
        assertThat(payoff).isEqualTo(new Payoff(amount("11053815.00"), amount("0.00"), amount("3634.00"), amount("0.00")));
    }

    /** On the second due date the first instalment is 28 days late, and nothing has accrued on the scheduled rest yet. */
    @Test
    void overdueInstalmentsBringTheirInterestAndPenaltyButNoAccruedInterest() {
        Payoff payoff = CHARGES.payoff(amount("12000000.00"), START, List.of(recognised(FIRST, false), recognised(SECOND, false), REST),
                SECOND_DUE);
        assertThat(payoff).isEqualTo(new Payoff(amount("12000000.00"), amount("230538.00"), amount("0.00"), amount("4089.00")));
        assertThat(payoff.total()).isEqualTo("12234627.00");
    }

    @Test
    void aBusinessDateBeforeTheStartAccruesNothing() {
        Payoff payoff = CHARGES.payoff(amount("12000000.00"), START, List.of(FIRST, SECOND, REST), START.minusDays(5));
        assertThat(payoff.accruedInterest()).isZero();
    }
}
