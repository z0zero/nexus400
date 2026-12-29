package io.nexus400.query.account;

import io.nexus400.core.money.Money;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

/**
 * What happened on an account in a period.
 *
 * @param opening sum of all lines of earlier business dates
 * @param closing opening plus the lines of the period
 * @param lines in posting order
 */
public record AccountStatement(
        String accountNo,
        String customerName,
        String branch,
        String productCode,
        String currency,
        LocalDate from,
        LocalDate to,
        BigDecimal opening,
        BigDecimal closing,
        Totals totals,
        List<Line> lines) {

    /** @param balanceAfter opening plus the lines up to this one */
    public record Line(String reference, int lineNo, String txnCode, LocalDate businessDate, LocalDateTime postedAt, String channel,
            String narrative, String drCr, BigDecimal amount, BigDecimal balanceAfter) {
    }

    public record Totals(BigDecimal debitAmount, BigDecimal creditAmount, long debitCount, long creditCount) {

        static Totals of(List<Line> lines) {
            return new Totals(sum(lines, "D"), sum(lines, "C"), count(lines, "D"), count(lines, "C"));
        }

        private static BigDecimal sum(List<Line> lines, String side) {
            return lines.stream().filter(line -> line.drCr().equals(side)).map(Line::amount).reduce(Money.ZERO, BigDecimal::add);
        }

        private static long count(List<Line> lines, String side) {
            return lines.stream().filter(line -> line.drCr().equals(side)).count();
        }
    }

    static AccountStatement of(AccountSummary account, StatementPeriod period, BigDecimal opening, List<Line> lines) {
        return new AccountStatement(account.accountNo(), account.customerName(), account.branch(), account.productCode(),
                account.currency(), period.from(), period.to(), opening, lines.isEmpty() ? opening : lines.getLast().balanceAfter(),
                Totals.of(lines), lines);
    }
}
