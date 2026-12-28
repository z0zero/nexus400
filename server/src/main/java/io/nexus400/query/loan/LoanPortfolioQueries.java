package io.nexus400.query.loan;

import io.nexus400.query.KnownCodes;
import io.nexus400.query.ReadDatabase;
import io.nexus400.query.loan.LoanPortfolioReport.Position;
import io.nexus400.query.system.CurrentBusinessDate;
import java.time.LocalDate;
import java.util.List;
import org.springframework.stereotype.Repository;

@Repository
public class LoanPortfolioQueries {

    private final ReadDatabase database;
    private final KnownCodes codes;

    LoanPortfolioQueries(ReadDatabase database, KnownCodes codes) {
        this.database = database;
        this.codes = codes;
    }

    /** @param branch null for the whole bank */
    public LoanPortfolioReport report(String branch) {
        codes.requireBranch(branch);
        return database.read(jdbc -> {
            LocalDate businessDate = CurrentBusinessDate.read(jdbc);
            List<Position> positions = jdbc.sql("""
                            select l.branch_code as branch, l.oldest_due_date, count(*) as loans, sum(l.outstanding) as outstanding,
                                   coalesce(sum(due.amount), 0) as due_amount
                            from v_loan l left join (
                                select account_no, sum(principal + interest) as amount
                                from v_loan_instalment where instalment_status = 'DUE' group by account_no) due
                              on due.account_no = l.account_no
                            where l.loan_status = 'ACTIVE'
                            """ + (branch == null ? "" : " and l.branch_code = :branch ") + " group by l.branch_code, l.oldest_due_date")
                    .param("branch", branch)
                    .query(Position.class)
                    .list();
            return LoanPortfolioReport.of(businessDate, branch, positions);
        });
    }
}
