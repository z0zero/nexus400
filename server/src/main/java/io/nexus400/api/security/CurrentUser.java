package io.nexus400.api.security;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.Role;
import io.nexus400.core.command.UserContext;
import java.math.BigDecimal;
import java.util.List;

/** @param authority amount per currency the user may post or approve alone; empty means none */
record CurrentUser(String userId, String name, String role, String roleName, String branch, Role.Scope scope, List<String> permissions,
        List<Authority> authority) {

    record Authority(String currency, BigDecimal amount) {
    }

    static CurrentUser of(UserContext user, Catalog catalog) {
        Role role = user.role();
        List<Authority> authority = catalog.currencies().stream()
                .map(currency -> new Authority(currency.code(), catalog.authority(role, currency.code())))
                .filter(entry -> entry.amount().signum() > 0)
                .toList();
        return new CurrentUser(user.userId(), user.name(), role.code(), role.name(), user.branch(), role.scope(),
                role.permissions().stream().sorted().toList(), authority);
    }
}
