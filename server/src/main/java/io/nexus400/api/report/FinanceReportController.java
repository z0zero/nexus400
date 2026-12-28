package io.nexus400.api.report;

import io.nexus400.query.report.BalanceSheet;
import io.nexus400.query.report.FinanceReports;
import io.nexus400.query.report.IncomeStatement;
import java.time.LocalDate;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/reports")
class FinanceReportController {

    private final FinanceReports reports;

    FinanceReportController(FinanceReports reports) {
        this.reports = reports;
    }

    @GetMapping("/balance-sheet")
    @PreAuthorize("hasAuthority('report:finance')")
    BalanceSheet balanceSheet(@RequestParam(required = false) LocalDate businessDate, @RequestParam(required = false) String branch) {
        return reports.balanceSheet(businessDate, branch);
    }

    @GetMapping("/income-statement")
    @PreAuthorize("hasAuthority('report:finance')")
    IncomeStatement incomeStatement(@RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to,
            @RequestParam(required = false) String branch) {
        return reports.incomeStatement(from, to, branch);
    }
}
