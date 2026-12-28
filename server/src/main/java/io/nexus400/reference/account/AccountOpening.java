package io.nexus400.reference.account;

import io.nexus400.core.catalog.Product;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.customer.Customer;
import io.nexus400.reference.customer.CustomerStore;
import io.nexus400.reference.numbering.NumberSeries;
import java.time.LocalDate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Creates customer accounts. Every operation that needs a new account, deposits and loans included, comes here. */
@Repository
public class AccountOpening {

    private final JdbcClient jdbc;
    private final CustomerStore customers;
    private final NumberSeries numbers;

    AccountOpening(JdbcClient jdbc, CustomerStore customers, NumberSeries numbers) {
        this.jdbc = jdbc;
        this.customers = customers;
        this.numbers = numbers;
    }

    /** Keeps the customer from becoming inactive until the transaction ends. Take this lock after all account locks. */
    public void requireActiveCustomer(String cifNo, String field) {
        Customer customer = customers.lock(cifNo).orElseThrow(() -> NxException.onField(ErrorCode.CUSTOMER_NOT_FOUND, field));
        if (!customer.active()) {
            throw NxException.onField(ErrorCode.CUSTOMER_INACTIVE, field);
        }
    }

    /** Opens an active account without money and returns its number. */
    public String open(String cifNo, String branch, Product product, String currency, LocalDate openedOn) {
        String accountNo = numbers.nextAccountNo(branch, product.accountClass());
        jdbc.sql("""
                        insert into account (account_no, cif_no, branch_code, product_code, control_gl, currency, opened_on, last_customer_txn_on)
                        values (:accountNo, :cifNo, :branch, :product, :controlGl, :currency, :openedOn, :lastActivity)
                        """)
                .param("accountNo", accountNo)
                .param("cifNo", cifNo)
                .param("branch", branch)
                .param("product", product.code())
                .param("controlGl", product.controlGl())
                .param("currency", currency)
                .param("openedOn", openedOn)
                .param("lastActivity", product.kind().transactional() ? openedOn : null)
                .update();
        return accountNo;
    }
}
