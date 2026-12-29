package io.nexus400.query.report;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.GlAccount;
import io.nexus400.core.catalog.GlAccount.GlClass;
import io.nexus400.query.DateRange;
import io.nexus400.query.KnownCodes;
import io.nexus400.query.ReadDatabase;
import io.nexus400.query.report.GlBalances.Balance;
import io.nexus400.query.system.CurrentBusinessDate;
import java.time.LocalDate;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** The two statements finance reports from the ledger. */
@Repository
public class FinanceReports {

    private static final Set<GlClass> POSITION = EnumSet.of(GlClass.ASSET, GlClass.LIABILITY, GlClass.EQUITY);
    private static final Set<GlClass> RESULT = EnumSet.of(GlClass.INCOME, GlClass.EXPENSE);

    private final ReadDatabase database;
    private final KnownCodes codes;
    private final Catalog catalog;
    private final List<String> resultAccounts;

    FinanceReports(ReadDatabase database, KnownCodes codes, Catalog catalog) {
        this.database = database;
        this.codes = codes;
        this.catalog = catalog;
        this.resultAccounts = catalog.glAccounts().stream()
                .filter(account -> RESULT.contains(account.glClass()))
                .map(GlAccount::code).toList();
    }

    /**
     * Balances at the end of a date.
     *
     * @param businessDate null for the current one
     * @param branch null for the whole bank
     */
    public BalanceSheet balanceSheet(LocalDate businessDate, String branch) {
        codes.requireBranch(branch);
        return database.read(jdbc -> {
            LocalDate date = businessDate == null ? CurrentBusinessDate.read(jdbc) : businessDate;
            List<Balance> balances = inBranch(branch, jdbc.sql("""
                            select gl_code as gl, currency, cast(sum(debit_total - credit_total) as decimal(19, 2)) as net
                            from v_gl_movement
                            where business_date <= :date
                            """ + condition(branch) + " group by gl_code, currency").param("date", date)).query(Balance.class).list();
            return new BalanceSheet(date, branch, GlBalances.perCurrency(catalog, balances, POSITION, BalanceSheet.Section::of));
        });
    }

    /**
     * Income and expense of a period. The year-end close is no part of the result, it only moves it to equity.
     *
     * @param from null for the first day of the year
     * @param to null for the current business date
     * @param branch null for the whole bank
     */
    public IncomeStatement incomeStatement(LocalDate from, LocalDate to, String branch) {
        codes.requireBranch(branch);
        return database.read(jdbc -> {
            LocalDate last = to == null ? CurrentBusinessDate.read(jdbc) : to;
            DateRange period = new DateRange(from == null ? last.withDayOfYear(1) : from, last);
            List<Balance> balances = inBranch(branch, jdbc.sql("""
                            select gl_code as gl, currency,
                                   cast(sum(case dr_cr when 'D' then amount else -amount end) as decimal(19, 2)) as net
                            from v_journal_line
                            where business_date between :from and :to and txn_code <> 'YEC' and gl_code in (:accounts)
                            """ + condition(branch) + " group by gl_code, currency")
                    .param("from", period.from())
                    .param("to", period.to())
                    .param("accounts", resultAccounts)).query(Balance.class).list();
            return new IncomeStatement(period.from(), period.to(), branch,
                    GlBalances.perCurrency(catalog, balances, RESULT, IncomeStatement.Section::of));
        });
    }

    private static String condition(String branch) {
        return branch == null ? "" : " and branch_code = :branch";
    }

    private static JdbcClient.StatementSpec inBranch(String branch, JdbcClient.StatementSpec query) {
        return branch == null ? query : query.param("branch", branch);
    }
}
