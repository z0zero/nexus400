package io.nexus400.reference.virtualaccount;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Virtual accounts. One is protected by the lock of the account behind it, so read it again after taking that lock. */
@Repository
public class VirtualAccountStore {

    private final JdbcClient jdbc;

    VirtualAccountStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** A closed virtual account counts as missing. */
    public VirtualAccount requireActive(String vaNo, String field) {
        return jdbc.sql("select va_no, name, account_no from virtual_account where va_no = ? and status = 'ACTIVE'").param(vaNo)
                .query(VirtualAccount.class)
                .optional()
                .orElseThrow(() -> NxException.onField(ErrorCode.VA_NOT_FOUND, field));
    }

    void insert(VirtualAccount account) {
        jdbc.sql("insert into virtual_account (va_no, name, account_no) values (?, ?, ?)")
                .params(account.vaNo(), account.name(), account.accountNo())
                .update();
    }

    void close(String vaNo) {
        jdbc.sql("update virtual_account set status = 'CLOSED' where va_no = ?").param(vaNo).update();
    }
}
