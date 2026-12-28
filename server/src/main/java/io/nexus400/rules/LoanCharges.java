package io.nexus400.rules;

import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.List;
import java.util.function.Function;
import java.util.function.Predicate;

/** What late or early repayment of a loan costs. */
public record LoanCharges(BigDecimal rate, BigDecimal penaltyRate, Currency currency) {

    /**
     * An instalment of a running loan.
     *
     * @param recognisedOn business date on which it fell due, or null while it is scheduled
     */
    public record Position(LocalDate dueDate, BigDecimal principal, BigDecimal interest, LocalDate recognisedOn, boolean paid) {

        private boolean scheduled() {
            return recognisedOn == null;
        }

        private boolean due() {
            return !scheduled() && !paid;
        }
    }

    /** The parts of the amount that ends a loan. */
    public record Payoff(BigDecimal principal, BigDecimal interestDue, BigDecimal accruedInterest, BigDecimal penalty) {

        public BigDecimal total() {
            return principal.add(interestDue).add(accruedInterest).add(penalty);
        }
    }

    /** @param instalment unpaid principal and interest */
    public BigDecimal penalty(BigDecimal instalment, LocalDate recognisedOn, LocalDate businessDate) {
        return SimpleInterestBasis.between(recognisedOn, businessDate, instalment, penaltyRate).toPosting(currency);
    }

    /**
     * Interest of an instalment that fell due is income already. Only the principal that is still scheduled earns interest for the
     * days since the last due date.
     *
     * @param outstanding balance of the loan account
     */
    public Payoff payoff(BigDecimal outstanding, LocalDate startDate, List<Position> plan, LocalDate businessDate) {
        LocalDate interestSettledUntil = plan.stream().filter(position -> !position.scheduled()).map(Position::dueDate)
                .max(Comparator.naturalOrder()).orElse(startDate);
        BigDecimal scheduledPrincipal = sum(plan, Position::scheduled, Position::principal);
        BigDecimal accrued = SimpleInterestBasis.between(interestSettledUntil, businessDate, scheduledPrincipal, rate).toPosting(currency);
        BigDecimal penalties = sum(plan, Position::due,
                position -> penalty(position.principal().add(position.interest()), position.recognisedOn(), businessDate));
        return new Payoff(outstanding, sum(plan, Position::due, Position::interest), accrued, penalties);
    }

    private static BigDecimal sum(List<Position> plan, Predicate<Position> counted, Function<Position, BigDecimal> amount) {
        return plan.stream().filter(counted).map(amount).reduce(Money.ZERO, BigDecimal::add);
    }
}
