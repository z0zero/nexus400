package io.nexus400.core.command;

import io.nexus400.core.catalog.Role;

/** The authenticated identity a command runs for. */
public record UserContext(String userId, String name, Role role, String branch) {

    /** Bank-scoped roles act across branches; branch-scoped roles only at their own. */
    public boolean mayActFor(String otherBranch) {
        return !role.branchScoped() || branch.equals(otherBranch);
    }
}
