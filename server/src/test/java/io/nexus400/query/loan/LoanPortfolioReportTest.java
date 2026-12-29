package io.nexus400.query.loan;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.query.loan.LoanPortfolioReport.BranchLine;
import io.nexus400.query.loan.LoanPortfolioReport.Line;
import io.nexus400.query.loan.LoanPortfolioReport.Position;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class LoanPortfolioReportTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 6, 30);

    private static Position position(String branch, Integer daysLate, long loans, String outstanding, String due) {
        return new Position(branch, daysLate == null ? null : TODAY.minusDays(daysLate), loans, new BigDecimal(outstanding),
                new BigDecimal(due));
    }

    @ParameterizedTest
    @CsvSource(value = {"-, CURRENT", "0, CURRENT", "1, FROM_1_TO_30", "30, FROM_1_TO_30", "31, FROM_31_TO_60", "60, FROM_31_TO_60",
        "61, FROM_61_TO_90", "90, FROM_61_TO_90", "91, OVER_90"}, nullValues = "-")
    void aLoanCountsInTheBucketOfItsOldestUnpaidInstalment(Integer daysLate, String bucket) {
        LoanPortfolioReport report = LoanPortfolioReport.of(TODAY, null, List.of(position("001", daysLate, 1, "10.00", "1.00")));
        assertThat(report.buckets()).filteredOn(line -> line.count() > 0).extracting(Line::bucket).containsExactly(bucket);
    }

    @Test
    void bucketsAndBranchesAddUpToTheTotal() {
        LoanPortfolioReport report = LoanPortfolioReport.of(TODAY, null, List.of(position("003", null, 2, "500.00", "0.00"),
                position("001", 5, 1, "300.00", "30.00"), position("003", 20, 1, "200.00", "20.00")));
        assertThat(report.buckets()).extracting(Line::bucket)
                .containsExactly("CURRENT", "FROM_1_TO_30", "FROM_31_TO_60", "FROM_61_TO_90", "OVER_90");
        assertThat(report.buckets().get(1)).isEqualTo(new Line("FROM_1_TO_30", 2, new BigDecimal("500.00"), new BigDecimal("50.00")));
        assertThat(report.branches()).containsExactly(new BranchLine("001", 1, new BigDecimal("300.00")),
                new BranchLine("003", 3, new BigDecimal("700.00")));
        assertThat(report.totalCount()).isEqualTo(4);
        assertThat(report.totalOutstanding()).isEqualTo("1000.00");
    }
}
