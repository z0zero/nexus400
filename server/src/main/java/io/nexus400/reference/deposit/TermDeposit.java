package io.nexus400.reference.deposit;

import java.math.BigDecimal;
import java.time.LocalDate;

/** The running or last cycle of a term deposit. Balance and accrued interest are kept in its account. */
public record TermDeposit(String accountNo, String linkedAccountNo, BigDecimal principal, BigDecimal rate, int termMonths,
        LocalDate startDate, LocalDate maturityDate, Instruction instruction, Status status) {

    public enum Instruction { PAYOUT, ROLLOVER_PRINCIPAL, ROLLOVER_ALL }

    public enum Status { ACTIVE, MATURED, BROKEN }
}
