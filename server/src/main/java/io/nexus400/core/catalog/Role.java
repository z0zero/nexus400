package io.nexus400.core.catalog;

import java.util.Set;

public record Role(String code, String name, Scope scope, Set<String> permissions, boolean service) {

    public enum Scope { BRANCH, BANK }

    public boolean permits(String permission) {
        return permissions.contains(permission);
    }

    public boolean branchScoped() {
        return scope == Scope.BRANCH;
    }
}
