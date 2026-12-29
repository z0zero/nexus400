package io.nexus400.api.security;

import static java.nio.charset.StandardCharsets.UTF_8;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** @param jwtSecret signing key for session tokens, or blank for a random one that lives as long as the process */
@ConfigurationProperties("nexus.security")
record SecurityProperties(String jwtSecret, Duration tokenLifetime) {

    private static final int MIN_SECRET_BYTES = 32;

    SecurityProperties {
        if (jwtSecret != null && !jwtSecret.isBlank() && jwtSecret.getBytes(UTF_8).length < MIN_SECRET_BYTES) {
            throw new IllegalArgumentException("nexus.security.jwt-secret needs at least " + MIN_SECRET_BYTES + " bytes");
        }
    }

    boolean hasSecret() {
        return jwtSecret != null && !jwtSecret.isBlank();
    }

    @Override
    public String toString() {
        return "SecurityProperties[tokenLifetime=" + tokenLifetime + "]";
    }
}
