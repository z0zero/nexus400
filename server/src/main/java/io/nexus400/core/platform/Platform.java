package io.nexus400.core.platform;

/** What the active engine runs on. Both methods answer even when the platform is down. */
public interface Platform {

    DatabaseInfo database();

    NativeStatus nativeStatus();
}
