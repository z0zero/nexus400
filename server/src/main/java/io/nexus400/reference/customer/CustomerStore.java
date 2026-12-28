package io.nexus400.reference.customer;

import java.time.LocalDate;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Customer files. They are locked after all accounts. */
@Repository
public class CustomerStore {

    private final JdbcClient jdbc;

    CustomerStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Keeps the customer from changing and from getting another account until the transaction ends. */
    public Optional<Customer> lock(String cifNo) {
        return jdbc.sql("select cif_no, branch_code as branch, status = 'ACTIVE' as active from customer where cif_no = ? for no key update")
                .param(cifNo)
                .query(Customer.class)
                .optional();
    }

    void insert(String cifNo, CifCreateHandler.Payload file, LocalDate openedOn) {
        jdbc.sql("""
                        insert into customer (cif_no, branch_code, name, type, risk_rating, email, phone, opened_on)
                        values (:cifNo, :branch, :name, :type, :riskRating, coalesce(:email, ''), coalesce(:phone, ''), :openedOn)
                        """)
                .param("cifNo", cifNo)
                .param("branch", file.branch())
                .param("name", file.name())
                .param("type", file.type())
                .param("riskRating", file.riskRating())
                .param("email", file.email())
                .param("phone", file.phone())
                .param("openedOn", openedOn)
                .update();
    }

    /** Fields the change does not mention keep their value. */
    void update(CifUpdateHandler.Payload change) {
        jdbc.sql("""
                        update customer
                        set name = coalesce(:name, name), risk_rating = coalesce(:riskRating, risk_rating), email = coalesce(:email, email),
                            phone = coalesce(:phone, phone), status = coalesce(:status, status)
                        where cif_no = :cifNo
                        """)
                .param("name", change.name())
                .param("riskRating", change.riskRating())
                .param("email", change.email())
                .param("phone", change.phone())
                .param("status", change.status())
                .param("cifNo", change.cifNo())
                .update();
    }

    boolean hasOpenAccounts(String cifNo) {
        return jdbc.sql("select exists (select 1 from account where cif_no = ? and status <> 'CLOSED')").param(cifNo)
                .query(Boolean.class).single();
    }
}
