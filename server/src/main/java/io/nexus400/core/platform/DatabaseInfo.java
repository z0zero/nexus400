package io.nexus400.core.platform;

/** @param version null while the database cannot be reached */
public record DatabaseInfo(String product, String version) {
}
