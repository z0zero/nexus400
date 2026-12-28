package io.nexus400.reference.staff;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.UserContext;
import io.nexus400.core.identity.StaffDirectory;
import io.nexus400.core.identity.StaffMember;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Staff kept in the reference database. */
@Repository
public class ReferenceStaffDirectory implements StaffDirectory {

    private final JdbcClient jdbc;
    private final Catalog catalog;

    ReferenceStaffDirectory(JdbcClient jdbc, Catalog catalog) {
        this.jdbc = jdbc;
        this.catalog = catalog;
    }

    @Override
    public Optional<StaffMember> find(String userId) {
        return jdbc.sql("select user_id, name, role_code, branch_code, status, password_hash from app_user where user_id = ?")
                .param(userId)
                .query((row, number) -> new StaffMember(
                        new UserContext(row.getString("user_id"), row.getString("name"), catalog.role(row.getString("role_code")),
                                row.getString("branch_code")),
                        "ACTIVE".equals(row.getString("status")),
                        row.getString("password_hash")))
                .optional();
    }

    /** The identity behind a stored maker. It exists because approvals reference the user table. */
    public UserContext user(String userId) {
        return find(userId).orElseThrow(() -> new IllegalStateException("Unknown user " + userId)).user();
    }
}
