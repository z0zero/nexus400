package io.nexus400.api;

import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.Channel;
import io.nexus400.core.command.Operation;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.util.List;
import java.util.Map;
import java.util.function.UnaryOperator;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** Lists of outgoing payments, payees and suspense items. Every answer is also held against the OpenAPI schema. */
@SandboxTest
class PaymentQueryApiIT {

    private static final String ORDERS = "/api/v1/payments/orders";
    private static final String VIRTUAL_ACCOUNTS = "/api/v1/payments/virtual-accounts";
    private static final String SUSPENSE = "/api/v1/suspense";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private void send(String destination) {
        assertPosted(bank.execute(TELLER, Operation.EXTERNAL_TRANSFER, Map.of("rail", "BIFAST", "fromAccountNo", "001400000001",
                "toBank", "SYNBANK", "toAccountNo", destination, "beneficiaryName", "Synthetic Payee", "amount", "10000")));
    }

    private void receive(String toAccountNo) {
        assertPosted(bank.executeOn(Channel.RAIL, Operation.INCOMING_CREDIT, Bank.newKey(),
                Map.of("rail", "SKNBI", "toAccountNo", toAccountNo, "amount", "300000", "senderBank", "SYNBANK",
                        "senderName", "Synthetic Sender")));
    }

    private static UnaryOperator<MockHttpServletRequestBuilder> status(String status) {
        return request -> request.param("status", status);
    }

    private static List<String> column(Api.Answer page, String name) {
        return page.expect(200).body().required("items").valueStream().map(item -> item.required(name).stringValue()).toList();
    }

    /** More than nine, because identifiers sort as text. */
    @Test
    void ordersAreListedNewestFirst() {
        IntStream.range(0, 11).forEach(number -> send("7000000001"));
        assertThat(column(api.get(TELLER, ORDERS), "orderId"))
                .containsExactly("PO11", "PO10", "PO9", "PO8", "PO7", "PO6", "PO5", "PO4", "PO3", "PO2", "PO1");
        Api.Answer second = api.get(TELLER, ORDERS, request -> request.param("size", "4").param("page", "1"));
        assertThat(column(second, "orderId")).containsExactly("PO7", "PO6", "PO5", "PO4");
        assertThat(second.body().required("total").intValue()).isEqualTo(11);
    }

    @Test
    void anOrderShowsItsJournalsAndTheAnswerOfTheRail() {
        send("7000000001");
        send("7000000888");
        Api.Answer settled = api.get(TELLER, ORDERS, status("SETTLED")).expect(200);
        assertThat(settled.body().required("items")).hasSize(1);
        assertThat(settled.text("/items/0/fromAccountNo")).isEqualTo("001400000001");
        assertThat(settled.text("/items/0/amount")).isEqualTo("10000.00");
        assertThat(settled.text("/items/0/fee")).isEqualTo("2500.00");
        assertThat(settled.text("/items/0/reference")).isEqualTo("NX40019");
        assertThat(settled.text("/items/0/settlementReference")).isEqualTo("NX40020");
        assertThat(settled.text("/items/0/resolvedAt")).endsWith("+07:00");

        Api.Answer open = api.get(TELLER, ORDERS, status("IN_DOUBT")).expect(200);
        assertThat(column(open, "orderId")).containsExactly("PO2");
        assertThat(open.body().at("/items/0/settlementReference").isNull()).isTrue();
        assertThat(open.text("/items/0/adapterMessage")).isNotEmpty();
        assertThat(column(api.get(TELLER, ORDERS, status("SENT")), "orderId")).isEmpty();
    }

    @Test
    void virtualAccountsAreFoundByStatus() {
        jdbc.sql("update virtual_account set status = 'CLOSED' where va_no = '88003000000001'").update();
        Api.Answer all = api.get(TELLER, VIRTUAL_ACCOUNTS);
        assertThat(column(all, "vaNo")).containsExactly("88001000000001", "88003000000001");
        assertThat(all.text("/items/0/name")).isEqualTo("Tirta Niaga invoices");
        assertThat(all.text("/items/0/customerName")).isEqualTo("Tirta Niaga");
        assertThat(column(api.get(TELLER, VIRTUAL_ACCOUNTS, status("ACTIVE")), "vaNo")).containsExactly("88001000000001");
        assertThat(column(api.get(TELLER, VIRTUAL_ACCOUNTS, status("CLOSED")), "accountNo")).containsExactly("003410000001");
    }

    @Test
    void payeesAreListedByCode() {
        Api.Answer billers = api.get(TELLER, "/api/v1/payments/billers");
        assertThat(column(billers, "billerCode")).containsExactly("NET01", "PWR01", "WTR01");
        assertThat(billers.text("/items/1/name")).isEqualTo("Nusa Power (synthetic)");
        Api.Answer merchants = api.get(TELLER, "/api/v1/payments/merchants");
        assertThat(column(merchants, "merchantId")).containsExactly("QR0001", "QR0002");
        assertThat(merchants.text("/items/0/city")).isEqualTo("Bandung");
    }

    @Test
    void suspenseItemsShowWhyTheyWaitAndHowTheyEnded() {
        receive("001400009999");
        receive("001400000006");
        assertPosted(bank.approve("BACKOFC02", bank.execute("BACKOFC01", Operation.SUSPENSE_RESOLVE,
                Map.of("suspenseId", "SU1", "action", "RETURN"))));

        assertThat(column(api.get("BACKOFC01", SUSPENSE), "suspenseId")).containsExactly("SU2", "SU1");
        Api.Answer open = api.get("BACKOFC01", SUSPENSE, status("OPEN"));
        assertThat(column(open, "reason")).containsExactly("ACCOUNT_DORMANT");
        assertThat(open.body().at("/items/0/resolutionReference").isNull()).isTrue();
        Api.Answer resolved = api.get("BACKOFC01", SUSPENSE, status("RESOLVED"));
        assertThat(column(resolved, "toAccountNo")).containsExactly("001400009999");
        assertThat(resolved.text("/items/0/reference")).isEqualTo("NX40019");
        assertThat(resolved.text("/items/0/resolutionReference")).isEqualTo("NX40021");
    }

    @ParameterizedTest
    @CsvSource({ORDERS + ", status, LOST", ORDERS + ", size, 201", VIRTUAL_ACCOUNTS + ", status, OPEN", SUSPENSE + ", status, ACTIVE",
            SUSPENSE + ", page, -1"})
    void aBadParameterIsNamed(String path, String name, String value) {
        Api.Answer refused = api.get("BACKOFC01", path, request -> request.param(name, value)).expectError(400, "VALIDATION_FAILED");
        assertThat(refused.text("/error/field")).isEqualTo(name);
    }

    @ParameterizedTest
    @CsvSource({ORDERS + ", OPER01", VIRTUAL_ACCOUNTS + ", OPER01", SUSPENSE + ", TELLER01"})
    void aRoleWithoutThePermissionSeesNothing(String path, String user) {
        api.get(user, path).expectError(403, "FORBIDDEN");
    }
}
