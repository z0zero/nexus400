package io.nexus400.core.identity;

import java.util.Optional;

/** Source of the identities the API authenticates. Each engine brings the directory that belongs to its data. */
public interface StaffDirectory {

    Optional<StaffMember> find(String userId);
}
