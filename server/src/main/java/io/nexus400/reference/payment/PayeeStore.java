package io.nexus400.reference.payment;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Billers and merchants. No command changes them, so they are read without a lock. */
@Repository
class PayeeStore {

    private final JdbcClient jdbc;

    PayeeStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Payee requireBiller(String billerCode, String field) {
        return find("select biller_code as code, name from biller where biller_code = ?", billerCode)
                .orElseThrow(() -> NxException.onField(ErrorCode.BILLER_NOT_FOUND, field));
    }

    Payee requireMerchant(String merchantId, String field) {
        return find("select merchant_id as code, name from merchant where merchant_id = ?", merchantId)
                .orElseThrow(() -> NxException.onField(ErrorCode.MERCHANT_NOT_FOUND, field));
    }

    private Optional<Payee> find(String sql, String code) {
        return jdbc.sql(sql).param(code).query(Payee.class).optional();
    }
}
