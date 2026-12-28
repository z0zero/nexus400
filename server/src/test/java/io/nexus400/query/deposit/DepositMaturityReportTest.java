package io.nexus400.query.deposit;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.query.deposit.DepositMaturityReport.Line;
import io.nexus400.query.deposit.DepositMaturityReport.Maturing;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class DepositMaturityReportTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 1, 30);

    private static DepositMaturityReport reportOf(int... days) {
        return DepositMaturityReport.of(TODAY, null, IntStream.of(days)
                .mapToObj(day -> new Maturing(TODAY.plusDays(day), 2, new BigDecimal("100.00"), new BigDecimal("1.50"))).toList());
    }

    @ParameterizedTest
    @CsvSource({"-40, UP_TO_7", "0, UP_TO_7", "7, UP_TO_7", "8, FROM_8_TO_30", "30, FROM_8_TO_30", "31, FROM_31_TO_90",
        "90, FROM_31_TO_90", "91, FROM_91_TO_180", "180, FROM_91_TO_180", "181, OVER_180"})
    void aDepositCountsInTheBucketOfItsRemainingDays(int days, String bucket) {
        assertThat(reportOf(days).buckets()).filteredOn(line -> line.count() > 0).extracting(Line::bucket).containsExactly(bucket);
    }

    @Test
    void bucketsAddUpToTheTotal() {
        DepositMaturityReport report = reportOf(1, 2, 45);
        assertThat(report.buckets()).containsExactly(line("UP_TO_7", 4, "200.00", "3.00"), line("FROM_8_TO_30", 0, "0.00", "0.00"),
                line("FROM_31_TO_90", 2, "100.00", "1.50"), line("FROM_91_TO_180", 0, "0.00", "0.00"), line("OVER_180", 0, "0.00", "0.00"));
        assertThat(report.totalCount()).isEqualTo(6);
        assertThat(report.totalPrincipal()).isEqualTo("300.00");
    }

    private static Line line(String bucket, long count, String principal, String accrued) {
        return new Line(bucket, count, new BigDecimal(principal), new BigDecimal(accrued));
    }
}
