package io.nexus400.query.payment;

/** A row of V_VIRTUAL_ACCOUNT. */
public record VirtualAccount(String vaNo, String name, String accountNo, String customerName, VirtualAccountStatus status) {

    static final String COLUMNS = "va_no, va_name as name, account_no, customer_name, va_status as status";
}
