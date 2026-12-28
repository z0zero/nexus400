package io.nexus400.query.deposit;

import io.nexus400.core.money.Money;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.stream.Stream;

/** @param branch the only branch reported, or null for the whole bank */
public record DepositMaturityReport(LocalDate businessDate, String branch, List<Line> buckets, long totalCount, BigDecimal totalPrincipal) {

    /** Calendar days until maturity. A deposit that is overdue counts as maturing now. */
    enum Bucket {
        UP_TO_7(7), FROM_8_TO_30(30), FROM_31_TO_90(90), FROM_91_TO_180(180), OVER_180(Long.MAX_VALUE);

        private final long lastDay;

        Bucket(long lastDay) {
            this.lastDay = lastDay;
        }

        static Bucket of(long days) {
            return Stream.of(values()).filter(bucket -> days <= bucket.lastDay).findFirst().orElseThrow();
        }
    }

    public record Line(String bucket, long count, BigDecimal principal, BigDecimal accruedPosted) {
    }

    /** All deposits that mature on the same day. */
    record Maturing(LocalDate maturityDate, long deposits, BigDecimal principal, BigDecimal accruedPosted) {
    }

    static DepositMaturityReport of(LocalDate businessDate, String branch, List<Maturing> maturities) {
        List<Line> lines = Stream.of(Bucket.values()).map(bucket -> maturities.stream()
                .filter(maturing -> Bucket.of(ChronoUnit.DAYS.between(businessDate, maturing.maturityDate())) == bucket)
                .map(maturing -> new Line(bucket.name(), maturing.deposits(), maturing.principal(), maturing.accruedPosted()))
                .reduce(new Line(bucket.name(), 0, Money.ZERO, Money.ZERO), DepositMaturityReport::sum)).toList();
        return new DepositMaturityReport(businessDate, branch, lines, lines.stream().mapToLong(Line::count).sum(),
                lines.stream().map(Line::principal).reduce(Money.ZERO, BigDecimal::add));
    }

    private static Line sum(Line one, Line other) {
        return new Line(one.bucket(), one.count() + other.count(), one.principal().add(other.principal()),
                one.accruedPosted().add(other.accruedPosted()));
    }
}
