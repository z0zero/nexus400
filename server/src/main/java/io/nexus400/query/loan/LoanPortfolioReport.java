package io.nexus400.query.loan;

import io.nexus400.core.money.Money;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * @param branch the only branch reported, or null for the whole bank
 * @param branches branches with active loans, ascending
 */
public record LoanPortfolioReport(LocalDate businessDate, String branch, List<Line> buckets, List<BranchLine> branches, long totalCount,
        BigDecimal totalOutstanding) {

    /** Calendar days since the oldest unpaid due date. An instalment that fell due today is not late yet. */
    enum Bucket {
        CURRENT(0), FROM_1_TO_30(30), FROM_31_TO_60(60), FROM_61_TO_90(90), OVER_90(Long.MAX_VALUE);

        private final long lastDay;

        Bucket(long lastDay) {
            this.lastDay = lastDay;
        }

        static Bucket of(LocalDate oldestDueDate, LocalDate businessDate) {
            if (oldestDueDate == null) {
                return CURRENT;
            }
            long days = ChronoUnit.DAYS.between(oldestDueDate, businessDate);
            return Stream.of(values()).filter(bucket -> days <= bucket.lastDay).findFirst().orElseThrow();
        }
    }

    public record Line(String bucket, long count, BigDecimal outstanding, BigDecimal dueAmount) {
    }

    public record BranchLine(String branch, long count, BigDecimal outstanding) {
    }

    /** All loans of a branch with the same oldest unpaid due date, which is null when nothing is due. */
    record Position(String branch, LocalDate oldestDueDate, long loans, BigDecimal outstanding, BigDecimal dueAmount) {
    }

    static LoanPortfolioReport of(LocalDate businessDate, String branch, List<Position> positions) {
        List<Line> lines = Stream.of(Bucket.values()).map(bucket -> {
            List<Position> inBucket = positions.stream()
                    .filter(position -> Bucket.of(position.oldestDueDate(), businessDate) == bucket).toList();
            return new Line(bucket.name(), count(inBucket), outstanding(inBucket),
                    inBucket.stream().map(Position::dueAmount).reduce(Money.ZERO, BigDecimal::add));
        }).toList();
        Map<String, List<Position>> byBranch = positions.stream()
                .collect(Collectors.groupingBy(Position::branch, TreeMap::new, Collectors.toList()));
        List<BranchLine> branches = byBranch.entrySet().stream()
                .map(entry -> new BranchLine(entry.getKey(), count(entry.getValue()), outstanding(entry.getValue()))).toList();
        return new LoanPortfolioReport(businessDate, branch, lines, branches, count(positions), outstanding(positions));
    }

    private static long count(List<Position> positions) {
        return positions.stream().mapToLong(Position::loans).sum();
    }

    private static BigDecimal outstanding(List<Position> positions) {
        return positions.stream().map(Position::outstanding).reduce(Money.ZERO, BigDecimal::add);
    }
}
