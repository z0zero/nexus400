package io.nexus400.core.platform;

import java.time.OffsetDateTime;

/** Which build of the server this is. Commit and build time are null when the build did not record them. */
public record Release(String version, String commit, OffsetDateTime builtAt) {
}
