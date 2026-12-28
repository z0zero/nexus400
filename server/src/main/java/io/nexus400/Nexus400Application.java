package io.nexus400;

import io.nexus400.nativeibmi.NativeConfiguration;
import io.nexus400.reference.ReferenceConfiguration;
import io.nexus400.sandbox.SandboxProperties;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.Import;

/**
 * Starts the API with exactly one engine.
 *
 * <p>The engine packages are left out of the component scan on purpose. Their configurations decide by {@code nexus.engine}
 * whether they exist at all, so a server in native mode holds no reference bean it could fall back to.
 */
@SpringBootConfiguration
@EnableAutoConfiguration
@EnableConfigurationProperties(SandboxProperties.class)
@ComponentScan({"io.nexus400.api", "io.nexus400.config", "io.nexus400.parity", "io.nexus400.query"})
@Import({ReferenceConfiguration.class, NativeConfiguration.class})
public class Nexus400Application {

    public static void main(String[] arguments) {
        SpringApplication.run(Nexus400Application.class, arguments);
    }
}
