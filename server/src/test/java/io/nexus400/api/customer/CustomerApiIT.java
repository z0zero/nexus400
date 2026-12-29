package io.nexus400.api.customer;

import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertPosted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.Items;
import io.nexus400.support.SandboxTest;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;

@SandboxTest
class CustomerApiIT {

    private static final String CUSTOMERS = "/api/v1/customers";
    private static final String CUSTOMER = "/api/v1/customers/{cifNo}";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private List<String> found(String parameter, String value) {
        return Items.of(api.get(TELLER, CUSTOMERS, request -> request.param(parameter, value)).expect(200), "cifNo");
    }

    @Test
    void customersAreFoundByNumberNameBranchAndRisk() {
        assertThat(found("query", "00200")).containsExactly("0020000001", "0020000002", "0020000003");
        assertThat(found("query", " LARAS ")).containsExactly("0010000001", "0020000002");
        assertThat(found("query", "0000001")).as("only the start of a number counts").isEmpty();
        assertThat(found("query", "%")).as("no wildcards").isEmpty();
        assertThat(found("query", "")).hasSize(12);
        assertThat(found("risk", "HIGH")).containsExactly("0030000001");
        assertThat(Items.of(api.get(TELLER, CUSTOMERS, request -> request.param("branch", "002").param("query", "santoso").param("risk", "LOW"))
                .expect(200), "cifNo")).containsExactly("0020000001");
    }

    @Test
    void pagesAscendByNumber() {
        Api.Answer second = api.get(TELLER, CUSTOMERS, request -> request.param("size", "5").param("page", "2")).expect(200);
        assertThat(Items.of(second, "cifNo")).containsExactly("0030000001", "0030000002");
        assertThat(second.body().required("total").intValue()).isEqualTo(12);
    }

    @ParameterizedTest
    @CsvSource({"branch, 1", "branch, ''", "risk, SOME", "size, 0", "query, '\u0000'",
        "query, 012345678901234567890123456789012345678901234567890123456789012345678901234567890"})
    void aBadParameterIsNamed(String name, String value) {
        assertThat(api.get(TELLER, CUSTOMERS, request -> request.param(name, value)).expectError(400, "VALIDATION_FAILED").text("/error/field"))
                .isEqualTo(name);
    }

    @Test
    void theFileAddsDepositsPerCurrencyAndLoans() {
        Api.Answer saver = api.get(TELLER, CUSTOMER, "0010000001").expect(200);
        assertThat(saver.text("/name")).isEqualTo("Dina Laras");
        assertThat(saver.text("/email")).isEqualTo("cif0010000001@example.invalid");
        assertThat(saver.body().required("deposits").toString())
                .isEqualTo("[{\"currency\":\"IDR\",\"amount\":\"22500000.00\"},{\"currency\":\"USD\",\"amount\":\"1000.00\"}]");
        assertThat(saver.text("/loansOutstandingIdr")).isEqualTo("0.00");

        Api.Answer borrower = api.get(TELLER, CUSTOMER, "0010000002").expect(200);
        assertThat(borrower.text("/loansOutstandingIdr")).isEqualTo("12000000.00");
        assertThat(borrower.text("/deposits/0/amount")).isEqualTo("7800000.00");
        assertThat(api.get(TELLER, CUSTOMER, "0020000003").expect(200).body().required("deposits")).isEmpty();
        api.get(TELLER, CUSTOMER, "0019999999").expectError(404, "CUSTOMER_NOT_FOUND");
    }

    @Test
    void depositsStartWithRupiah() {
        assertCompleted(bank.execute("CSR01", Operation.ACCOUNT_OPEN,
                Map.of("cifNo", "0010000001", "productCode", "SAV-FCY", "branch", "001", "currency", "EUR")));
        assertThat(Items.of(api.get(TELLER, CUSTOMER, "0010000001").expect(200), "deposits", "currency")).containsExactly("IDR", "EUR", "USD");
    }

    @Test
    void aMissingContactIsNullAndNotAnEmptyText() {
        String cifNo = bank.execute("CSR01", Operation.CIF_CREATE, Map.of("name", "Synthetic Person", "type", "INDIVIDUAL",
                "branch", "001", "riskRating", "LOW", "email", " ")).result().required("cifNo").stringValue();
        Api.Answer file = api.get(TELLER, CUSTOMER, cifNo).expect(200);
        assertThat(file.body().required("email").isNull()).isTrue();
        assertThat(file.body().required("phone").isNull()).isTrue();
    }

    @Test
    void aClosedAccountStaysListedButIsNoDepositAnyMore() {
        CommandResult closing = bank.execute("CSR31", Operation.ACCOUNT_CLOSE,
                Map.of("accountNo", "003400000001", "payoutAccountNo", "003410000001", "reason", "Customer request"));
        assertPosted(bank.approve("BRMGR31", closing));
        assertThat(api.get(TELLER, CUSTOMER, "0030000002").expect(200).body().required("deposits")).isEmpty();
        Api.Answer accounts = api.get(TELLER, CUSTOMER + "/accounts", "0030000002").expect(200);
        assertThat(Items.of(accounts, "status")).containsExactly("CLOSED");
    }

    @Test
    void theAccountsOfACustomerAscendByNumber() {
        assertThat(Items.of(api.get(TELLER, CUSTOMER + "/accounts", "0010000001").expect(200), "accountNo"))
                .containsExactly("001400000001", "001420000001", "001500000001");
        assertThat(Items.of(api.get(TELLER, CUSTOMER + "/accounts", request -> request.param("size", "1").param("page", "1"), "0010000001")
                .expect(200), "accountNo")).containsExactly("001420000001");
        assertThat(Items.of(api.get(TELLER, CUSTOMER + "/accounts", "0020000003").expect(200), "accountNo")).isEmpty();
        api.get(TELLER, CUSTOMER + "/accounts", "0019999999").expectError(404, "CUSTOMER_NOT_FOUND");
    }

    @Test
    void filesAreForRolesThatServeCustomers() {
        api.get("FINANCE01", CUSTOMERS).expectError(403, "FORBIDDEN");
        api.get("OPER01", CUSTOMER, "0010000001").expectError(403, "FORBIDDEN");
        assertCompleted(bank.execute("CSR01", Operation.CIF_UPDATE, Map.of("cifNo", "0010000001", "name", "Dina Laras Putri")));
        assertThat(found("query", "laras putri")).containsExactly("0010000001");
    }
}
