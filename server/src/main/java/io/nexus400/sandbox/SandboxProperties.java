package io.nexus400.sandbox;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * @param enabled turns on seeding, reset, fault points and the synthetic staff
 * @param demoPassword the one password all synthetic staff share
 */
@ConfigurationProperties("nexus.sandbox")
public record SandboxProperties(boolean enabled, String demoPassword) {

    public SandboxProperties {
        if (enabled && (demoPassword == null || demoPassword.isBlank())) {
            throw new IllegalArgumentException("nexus.sandbox.demo-password must be set while the sandbox is enabled");
        }
    }

    @Override
    public String toString() {
        return "SandboxProperties[enabled=" + enabled + "]";
    }
}
