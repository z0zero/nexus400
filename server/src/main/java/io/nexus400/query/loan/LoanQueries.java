package io.nexus400.query.loan;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.money.Currency;
import io.nexus400.query.Filter;
import io.nexus400.query.PageRequest;
import io.nexus400.query.PageResult;
import io.nexus400.query.PagedQuery;
import io.nexus400.query.ReadDatabase;
import io.nexus400.query.loan.LoanDetail.PayoffQuote;
import io.nexus400.rules.LoanCharges;
import io.nexus400.rules.LoanCharges.Payoff;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class LoanQueries {

    private static final PagedQuery<LoanSummary> BY_ACCOUNT =
            new PagedQuery<>(LoanSummary.class, LoanSummary.COLUMNS, "v_loan", "account_no");

    private final ReadDatabase database;
    private final Currency rupiah;

    LoanQueries(ReadDatabase database, Catalog catalog) {
        this.database = database;
        this.rupiah = catalog.baseCurrency();
    }

    public PageResult<LoanSummary> list(PageRequest page) {
        return database.read(jdbc -> BY_ACCOUNT.page(jdbc, new Filter(), page));
    }

    public Optional<LoanDetail> find(String accountNo) {
        return database.read(jdbc -> jdbc.sql("select " + LoanSummary.COLUMNS + " from v_loan where account_no = ?")
                .param(accountNo)
                .query(LoanSummary.class)
                .optional()
                .map(loan -> detail(jdbc, loan)));
    }

    private LoanDetail detail(JdbcClient jdbc, LoanSummary loan) {
        List<LoanInstalment> instalments = jdbc.sql("select " + LoanInstalment.COLUMNS
                        + " from v_loan_instalment where account_no = ? order by instalment_no")
                .param(loan.accountNo())
                .query(LoanInstalment.class)
                .list();
        return new LoanDetail(loan, instalments, "ACTIVE".equals(loan.status()) ? quote(jdbc, loan, instalments) : null);
    }

    private PayoffQuote quote(JdbcClient jdbc, LoanSummary loan, List<LoanInstalment> instalments) {
        LocalDate businessDate = jdbc.sql("select business_date from v_business_day").query(LocalDate.class).single();
        Payoff payoff = new LoanCharges(loan.rate(), loan.penaltyRate(), rupiah).payoff(loan.outstanding(), loan.startDate(),
                instalments.stream().map(LoanInstalment::position).toList(), businessDate);
        return PayoffQuote.of(businessDate, payoff);
    }
}
