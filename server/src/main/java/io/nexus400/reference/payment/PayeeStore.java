package io.nexus400.reference.payment;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Billers and merchants. No command changes them, so they are read without a lock. */
@Repository
class PayeeStore {

    private final JdbcClient jdbc;

    PayeeStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Returns the name of the biller. */
    String requireBiller(String billerCode, String field) {
        return jdbc.sql("select name from biller where biller_code = ?").param(billerCode).query(String.class).optional()
                .orElseThrow(() -> NxException.onField(ErrorCode.BILLER_NOT_FOUND, field));
    }

    void requireMerchant(String merchantId, String field) {
        if (jdbc.sql("select merchant_id from merchant where merchant_id = ?").param(merchantId).query(String.class).optional().isEmpty()) {
            throw NxException.onField(ErrorCode.MERCHANT_NOT_FOUND, field);
        }
    }
}
