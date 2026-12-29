package io.nexus400.reference.staff;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.UserContext;
import io.nexus400.core.identity.StaffDirectory;
import io.nexus400.core.identity.StaffMember;
import io.nexus400.query.ReadDatabase;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Staff kept in the reference database. */
@Repository
public class ReferenceStaffDirectory implements StaffDirectory {

    private final JdbcClient jdbc;
    private final ReadDatabase database;
    private final Catalog catalog;

    ReferenceStaffDirectory(JdbcClient jdbc, ReadDatabase database, Catalog catalog) {
        this.jdbc = jdbc;
        this.database = database;
        this.catalog = catalog;
    }

    /** Signs somebody in, so it is no part of a command. */
    @Override
    public Optional<StaffMember> find(String userId) {
        return database.read(outside -> find(outside, userId));
    }

    private Optional<StaffMember> find(JdbcClient jdbc, String userId) {
        return jdbc.sql("select user_id, name, role_code, branch_code, status, password_hash from app_user where user_id = ?")
                .param(userId)
                .query((row, number) -> new StaffMember(
                        new UserContext(row.getString("user_id"), row.getString("name"), catalog.role(row.getString("role_code")),
                                row.getString("branch_code")),
                        "ACTIVE".equals(row.getString("status")),
                        row.getString("password_hash")))
                .optional();
    }

    /** The identity behind a stored maker, read in the transaction of the command. It exists because approvals reference the user table. */
    public UserContext user(String userId) {
        return find(jdbc, userId).orElseThrow(() -> new IllegalStateException("Unknown user " + userId)).user();
    }
}
