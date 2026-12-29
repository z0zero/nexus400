package io.nexus400.reference;

import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

@SandboxTest
class AccountOpenIT {

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private CommandResult open(String cifNo, String product, String branch, String currency) {
        return bank.execute("CSR01", Operation.ACCOUNT_OPEN,
                Map.of("cifNo", cifNo, "productCode", product, "branch", branch, "currency", currency));
    }

    @Test
    void aNewAccountContinuesTheSeriesOfBranchAndClassAndIsUsable() {
        CommandResult result = open("0010000001", "SAV-REG", "001", "IDR");
        assertThat(result.status()).as("%s", result).isEqualTo(CommandStatus.COMPLETED);
        String accountNo = result.result().required("accountNo").stringValue();
        assertThat(accountNo).isEqualTo("001400000008");
        Bank.assertPosted(bank.transfer("001400000001", accountNo, "100000.00"));
        assertThat(bank.ledger(accountNo)).isEqualTo("100000.00");
        bank.assertReconciled();
    }

    @ParameterizedTest
    @CsvSource({
        "0019999999, SAV-REG, 001, IDR, CUSTOMER_NOT_FOUND",
        "0010000001, SAV-REG, 002, IDR, BRANCH_SCOPE",
        "0010000001, SAV-REG, 001, USD, PRODUCT_NOT_ELIGIBLE",
        "0010000001, NO-SUCH, 001, IDR, PRODUCT_NOT_ELIGIBLE",
        "0010000001, TD-03M, 001, IDR, PRODUCT_NOT_ELIGIBLE"
    })
    void refusalsFollowTheContract(String cifNo, String product, String branch, String currency, ErrorCode expected) {
        assertRefused(open(cifNo, product, branch, currency), expected);
    }

    @Test
    void anInactiveCustomerGetsNoAccount() {
        jdbc.sql("update customer set status = 'INACTIVE' where cif_no = '0010000001'").update();
        assertRefused(open("0010000001", "SAV-REG", "001", "IDR"), ErrorCode.CUSTOMER_INACTIVE);
    }

    @Test
    void simultaneousOpeningsLeaveNoGapsAndNoDuplicates() throws Exception {
        List<CommandResult> results = Together.run(12, number -> open("001000000" + (1 + number % 5), "SAV-REG", "001", "IDR"));
        assertThat(results.stream().map(result -> result.result().required("accountNo").stringValue()))
                .containsExactlyInAnyOrderElementsOf(IntStream.rangeClosed(8, 19).mapToObj("001400%06d"::formatted).toList());
    }
}
