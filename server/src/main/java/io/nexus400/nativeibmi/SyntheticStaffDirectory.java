package io.nexus400.nativeibmi;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.UserContext;
import io.nexus400.core.identity.StaffDirectory;
import io.nexus400.core.identity.StaffMember;
import io.nexus400.sandbox.CoreSeed;
import io.nexus400.sandbox.SandboxProperties;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/**
 * The synthetic staff of the core seed, so that a user can sign in and see the state of an unreachable IBM i. Outside a sandbox
 * nobody can sign in.
 */
@Component
class SyntheticStaffDirectory implements StaffDirectory {

    private final Map<String, StaffMember> staff;

    SyntheticStaffDirectory(Catalog catalog, SandboxProperties sandbox, PasswordEncoder passwords) {
        this.staff = sandbox.enabled() ? load(catalog, passwords.encode(sandbox.demoPassword())) : Map.of();
    }

    private static Map<String, StaffMember> load(Catalog catalog, String passwordHash) {
        return CoreSeed.load().users().stream()
                .map(user -> new StaffMember(new UserContext(user.userId(), user.name(), catalog.role(user.role()), user.branch()), true,
                        passwordHash))
                .collect(Collectors.toUnmodifiableMap(member -> member.user().userId(), Function.identity()));
    }

    @Override
    public Optional<StaffMember> find(String userId) {
        return Optional.ofNullable(staff.get(userId));
    }
}
