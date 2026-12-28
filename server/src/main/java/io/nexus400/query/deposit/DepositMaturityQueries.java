package io.nexus400.query.deposit;

import io.nexus400.query.ReadDatabase;
import io.nexus400.query.deposit.DepositMaturityReport.Maturing;
import java.time.LocalDate;
import java.util.List;
import org.springframework.stereotype.Repository;

@Repository
public class DepositMaturityQueries {

    private final ReadDatabase database;

    DepositMaturityQueries(ReadDatabase database) {
        this.database = database;
    }

    /** @param branch null for the whole bank */
    public DepositMaturityReport report(String branch) {
        return database.read(jdbc -> {
            LocalDate businessDate = jdbc.sql("select business_date from v_business_day").query(LocalDate.class).single();
            List<Maturing> maturities = jdbc.sql("""
                            select maturity_date, count(*) as deposits, sum(principal) as principal, sum(accrued_posted) as accrued_posted
                            from v_term_deposit where td_status = 'ACTIVE'
                            """ + (branch == null ? "" : " and branch_code = :branch ") + " group by maturity_date")
                    .param("branch", branch)
                    .query(Maturing.class)
                    .list();
            return DepositMaturityReport.of(businessDate, branch, maturities);
        });
    }
}
