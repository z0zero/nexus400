package io.nexus400.query.payment;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/** A row of V_PAYMENT_ORDER. */
public record PaymentOrder(
        String orderId,
        String rail,
        String fromAccountNo,
        String toBank,
        String toAccountNo,
        String beneficiaryName,
        BigDecimal amount,
        BigDecimal fee,
        OrderStatus status,
        String reference,
        String settlementReference,
        LocalDate businessDate,
        String maker,
        LocalDateTime createdAt,
        LocalDateTime resolvedAt,
        String adapterMessage) {

    static final String COLUMNS = """
            order_id, rail, account_no as from_account_no, to_bank, to_account_no, beneficiary_name, amount, fee, order_status as status,
            reference, settlement_reference, business_date, maker, created_at, resolved_at, adapter_message
            """;
}
