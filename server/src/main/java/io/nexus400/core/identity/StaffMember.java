package io.nexus400.core.identity;

import io.nexus400.core.command.UserContext;

/** A person or service identity that can sign in. */
public record StaffMember(UserContext user, boolean active, String passwordHash) {
}
