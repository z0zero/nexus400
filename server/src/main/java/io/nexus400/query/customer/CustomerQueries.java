package io.nexus400.query.customer;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.query.CurrencyAmount;
import io.nexus400.query.Filter;
import io.nexus400.query.PageRequest;
import io.nexus400.query.PageResult;
import io.nexus400.query.PagedQuery;
import io.nexus400.query.ReadDatabase;
import io.nexus400.query.SearchText;
import java.math.BigDecimal;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class CustomerQueries {

    private static final PagedQuery<CustomerSummary> BY_NUMBER =
            new PagedQuery<>(CustomerSummary.class, CustomerSummary.COLUMNS, "v_customer", "cif_no");

    private record Contact(String email, String phone) {
    }

    private final ReadDatabase database;
    private final Comparator<String> currencyOrder;

    CustomerQueries(ReadDatabase database, Catalog catalog) {
        this.database = database;
        this.currencyOrder = catalog.currencyOrder();
    }

    public PageResult<CustomerSummary> search(CustomerFilter criteria, PageRequest page) {
        Filter filter = new Filter()
                .matching("(position(:text in cif_no) = 1 or position(:text in lower(customer_name)) > 0)", "text",
                        SearchText.of(criteria.query()))
                .equal("branch_code", criteria.branch())
                .equal("risk_rating", criteria.risk() == null ? null : criteria.risk().name());
        return database.read(jdbc -> BY_NUMBER.page(jdbc, filter, page));
    }

    public Optional<CustomerDetail> find(String cifNo) {
        return database.read(jdbc -> jdbc.sql("select " + CustomerSummary.COLUMNS + " from v_customer where cif_no = ?")
                .param(cifNo)
                .query(CustomerSummary.class)
                .optional()
                .map(customer -> detail(jdbc, customer)));
    }

    private CustomerDetail detail(JdbcClient jdbc, CustomerSummary customer) {
        String cifNo = customer.cifNo();
        Contact contact = jdbc.sql("select email, phone from v_customer where cif_no = ?").param(cifNo).query(Contact.class).single();
        List<CurrencyAmount> deposits = jdbc.sql("""
                        select currency, sum(ledger_balance) as amount
                        from v_account
                        where cif_no = ? and product_kind <> 'LOAN' and account_status <> 'CLOSED'
                        group by currency
                        """)
                .param(cifNo).query(CurrencyAmount.class)
                .stream().sorted(Comparator.comparing(CurrencyAmount::currency, currencyOrder)).toList();
        BigDecimal loans = jdbc.sql("""
                        select cast(coalesce(sum(ledger_balance), 0) as decimal(19, 2))
                        from v_account
                        where cif_no = ? and product_kind = 'LOAN'
                        """)
                .param(cifNo).query(BigDecimal.class).single();
        return new CustomerDetail(customer, contact.email(), contact.phone(), deposits, loans);
    }
}
