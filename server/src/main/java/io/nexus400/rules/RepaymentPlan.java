package io.nexus400.rules;

import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
import io.nexus400.core.money.Rounding;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

/**
 * The plan of a loan that is repaid in equal monthly payments.
 *
 * @param payment what the borrower pays each month; only the last payment differs, because it settles the rounding of the others
 */
public record RepaymentPlan(BigDecimal payment, List<Line> lines) {

    public record Line(int number, LocalDate dueDate, BigDecimal principal, BigDecimal interest) {
    }

    private static final BigDecimal PERCENT_MONTHS_PER_YEAR = BigDecimal.valueOf(1_200);
    private static final int FACTOR_SCALE = 12;

    public static RepaymentPlan annuity(BigDecimal principal, BigDecimal ratePercent, int months, LocalDate startDate, Currency currency) {
        BigDecimal monthlyRate = ratePercent.divide(PERCENT_MONTHS_PER_YEAR, FACTOR_SCALE, RoundingMode.HALF_UP);
        BigDecimal payment = payment(principal, monthlyRate, months, currency);
        List<Line> lines = new ArrayList<>(months);
        BigDecimal outstanding = principal;
        for (int number = 1; number <= months; number++) {
            BigDecimal interest = Rounding.round(outstanding.multiply(monthlyRate), currency);
            BigDecimal repaid = number == months ? outstanding : payment.subtract(interest);
            // Counting from the start keeps the 31st: a month end reached in February does not shorten the later due dates.
            lines.add(new Line(number, startDate.plusMonths(number), repaid, interest));
            outstanding = outstanding.subtract(repaid);
        }
        return new RepaymentPlan(payment, List.copyOf(lines));
    }

    private static BigDecimal payment(BigDecimal principal, BigDecimal monthlyRate, int months, Currency currency) {
        if (monthlyRate.signum() == 0) {
            return quotient(principal, BigDecimal.valueOf(months), currency);
        }
        BigDecimal growth = BigDecimal.ONE.add(monthlyRate);
        BigDecimal factor = BigDecimal.ONE;
        for (int month = 0; month < months; month++) {
            factor = Rounding.round12(factor.multiply(growth));
        }
        return quotient(Rounding.round6(principal.multiply(monthlyRate).multiply(factor)), factor.subtract(BigDecimal.ONE), currency);
    }

    /** Divides straight to the posting scale, because rounding an already rounded quotient could move it by one unit. */
    private static BigDecimal quotient(BigDecimal dividend, BigDecimal divisor, Currency currency) {
        return dividend.divide(divisor, currency.postingScale(), RoundingMode.HALF_UP)
                .setScale(Money.STORAGE_SCALE, RoundingMode.UNNECESSARY);
    }
}
