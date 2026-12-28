package io.nexus400.sandbox;

import io.nexus400.core.contract.ContractFiles;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

/** The synthetic bank of contracts/fixtures/seed-core.json. */
public record CoreSeed(
        String name,
        LocalDate businessDate,
        String dayState,
        LocalDate previousBusinessDate,
        long nextReferenceNumber,
        List<User> users,
        List<Customer> customers,
        List<Account> accounts,
        List<TermDeposit> termDeposits,
        List<Loan> loans,
        List<Till> tills,
        List<VirtualAccount> virtualAccounts,
        List<Biller> billers,
        List<Merchant> merchants,
        List<FxRate> fxRates,
        List<Journal> journals) {

    public static CoreSeed load() {
        return ContractFiles.read("fixtures/seed-core.json", CoreSeed.class);
    }

    public record User(String userId, String name, String role, String branch) {
    }

    public record Customer(String cifNo, String branch, String name, String type, String riskRating, String status, String email,
            String phone, LocalDate openedOn) {
    }

    public record Account(String accountNo, String cifNo, String branch, String productCode, String currency, String status,
            String restriction, BigDecimal ledgerBalance, BigDecimal accruedInterest, BigDecimal accruedPosted, LocalDate openedOn,
            LocalDate lastCustomerTxnOn) {
    }

    public record TermDeposit(String accountNo, String linkedAccountNo, BigDecimal principal, BigDecimal rate, int termMonths,
            LocalDate startDate, LocalDate maturityDate, String instruction, String status) {
    }

    public record Loan(String accountNo, String settlementAccountNo, BigDecimal principal, BigDecimal rate, BigDecimal penaltyRate,
            int termMonths, LocalDate startDate, BigDecimal payment, String status, List<Instalment> instalments) {
    }

    public record Instalment(int number, LocalDate dueDate, BigDecimal principal, BigDecimal interest, String status) {
    }

    public record Till(String userId, String branch, LocalDate businessDate, String currency, BigDecimal opening, BigDecimal cashIn,
            BigDecimal cashOut, String status) {
    }

    public record VirtualAccount(String vaNo, String name, String accountNo, String status) {
    }

    public record Biller(String billerCode, String name) {
    }

    public record Merchant(String merchantId, String name, String city) {
    }

    public record FxRate(String currency, LocalDate rateDate, BigDecimal buy, BigDecimal mid, BigDecimal sell) {
    }

    public record Journal(String reference, String txnCode, LocalDate businessDate, String originBranch, String channel, String maker,
            String checker, String narrative, OffsetDateTime postedAt, List<Line> lines) {
    }

    public record Line(String branch, String gl, String accountNo, String currency, String drCr, BigDecimal amount) {
    }
}
