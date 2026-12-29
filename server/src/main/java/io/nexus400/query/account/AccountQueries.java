package io.nexus400.query.account;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.GlAccount.GlClass;
import io.nexus400.core.catalog.Product;
import io.nexus400.core.money.Money;
import io.nexus400.query.Filter;
import io.nexus400.query.NewestFirst;
import io.nexus400.query.PageRequest;
import io.nexus400.query.PageResult;
import io.nexus400.query.PagedQuery;
import io.nexus400.query.ReadDatabase;
import io.nexus400.query.SearchText;
import io.nexus400.query.system.CurrentBusinessDate;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class AccountQueries {

    private static final PagedQuery<AccountSummary> BY_NUMBER =
            new PagedQuery<>(AccountSummary.class, AccountSummary.COLUMNS, "v_account", "account_no");
    private static final PagedQuery<Hold> HOLDS =
            new PagedQuery<>(Hold.class, Hold.COLUMNS, "v_hold", NewestFirst.by("hold_id"));

    private final ReadDatabase database;
    private final Catalog catalog;

    AccountQueries(ReadDatabase database, Catalog catalog) {
        this.database = database;
        this.catalog = catalog;
    }

    public PageResult<AccountSummary> search(AccountFilter criteria, PageRequest page) {
        Filter filter = new Filter()
                .matching("(position(:text in account_no) = 1 or position(:text in cif_no) = 1"
                        + " or position(:text in lower(customer_name)) > 0)", "text", SearchText.of(criteria.query()))
                .equal("branch_code", criteria.branch())
                .equal("product_code", criteria.product())
                .equal("account_status", criteria.status() == null ? null : criteria.status().name());
        return database.read(jdbc -> BY_NUMBER.page(jdbc, filter, page));
    }

    /** Empty when the customer does not exist. */
    public Optional<PageResult<AccountSummary>> ofCustomer(String cifNo, PageRequest page) {
        return database.read(jdbc -> jdbc.sql("select cif_no from v_customer where cif_no = ?")
                .param(cifNo)
                .query(String.class)
                .optional()
                .map(found -> BY_NUMBER.page(jdbc, new Filter().equal("cif_no", found), page)));
    }

    public Optional<AccountDetail> find(String accountNo) {
        return database.read(jdbc -> summary(jdbc, accountNo)).map(this::detail);
    }

    /** Empty when the account does not exist. */
    public Optional<PageResult<Hold>> holds(String accountNo, PageRequest page) {
        return database.read(jdbc -> summary(jdbc, accountNo)
                .map(account -> HOLDS.page(jdbc, new Filter().equal("account_no", account.accountNo()), page)));
    }

    /**
     * Empty when the account does not exist.
     *
     * @param from null for the first day of the month in which the statement ends
     * @param to null for the current business date
     */
    public Optional<AccountStatement> statement(String accountNo, LocalDate from, LocalDate to) {
        return database.read(jdbc -> summary(jdbc, accountNo).map(account -> {
            LocalDate today = CurrentBusinessDate.read(jdbc);
            StatementPeriod period = StatementPeriod.of(from, to, today);
            String increase = catalog.glAccount(account.controlGl()).glClass() == GlClass.ASSET ? "D" : "C";
            BigDecimal opening = opening(jdbc, accountNo, increase, period.from());
            return AccountStatement.of(account, period, opening, lines(jdbc, accountNo, increase, period, opening));
        }));
    }

    private static Optional<AccountSummary> summary(JdbcClient jdbc, String accountNo) {
        return jdbc.sql("select " + AccountSummary.COLUMNS + " from v_account where account_no = ?")
                .param(accountNo)
                .query(AccountSummary.class)
                .optional();
    }

    /**
     * The balance stored with a line follows the order of posting. A sandbox that starts on another date posts days between those of
     * its seed, so a statement adds up its own lines instead.
     *
     * @param increase the side that adds to the balance of the account
     */
    private static BigDecimal opening(JdbcClient jdbc, String accountNo, String increase, LocalDate from) {
        return jdbc.sql("""
                        select cast(coalesce(sum(case when dr_cr = :increase then amount else -amount end), 0) as decimal(19, 2))
                        from v_journal_line
                        where account_no = :account and business_date < :from
                        """)
                .param("increase", increase)
                .param("account", accountNo)
                .param("from", from)
                .query(BigDecimal.class)
                .single();
    }

    private static List<AccountStatement.Line> lines(JdbcClient jdbc, String accountNo, String increase, StatementPeriod period,
            BigDecimal opening) {
        return jdbc.sql("""
                        select l.reference, l.line_no, l.txn_code, l.business_date, l.posted_at, j.channel, j.narrative, l.dr_cr, l.amount,
                               cast(:opening as decimal(19, 2)) + sum(case when l.dr_cr = :increase then l.amount else -l.amount end)
                                   over (order by l.journal_no, l.line_no rows unbounded preceding) as balance_after
                        from v_journal_line l
                                 join v_journal j on j.journal_no = l.journal_no
                        where l.account_no = :account and l.business_date between :from and :to
                        order by l.journal_no, l.line_no
                        """)
                .param("opening", opening)
                .param("increase", increase)
                .param("account", accountNo)
                .param("from", period.from())
                .param("to", period.to())
                .query(AccountStatement.Line.class)
                .list();
    }

    private AccountDetail detail(AccountSummary account) {
        Product product = catalog.product(account.productCode());
        return new AccountDetail(account, product.name(), catalog.branch(account.branch()).name(),
                product.minBalance() == null ? Money.ZERO : product.minBalance());
    }
}
