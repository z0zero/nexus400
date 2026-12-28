package io.nexus400;

import io.nexus400.nativeibmi.NativeConfiguration;
import io.nexus400.parity.ParityConfiguration;
import io.nexus400.reference.ReferenceConfiguration;
import io.nexus400.reference.schema.Migration;
import io.nexus400.sandbox.SandboxProperties;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.context.TypeExcludeFilter;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.webmvc.autoconfigure.error.ErrorMvcAutoConfiguration;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.ComponentScan.Filter;
import org.springframework.context.annotation.FilterType;
import org.springframework.context.annotation.Import;

/**
 * Starts the API with exactly one engine.
 *
 * <p>The engine packages are left out of the component scan on purpose. Their configurations decide by {@code nexus.engine}
 * whether they exist at all, so a server in native mode holds no reference bean it could fall back to. Errors outside the
 * controllers are answered by the API itself, not by the error page of the framework.
 */
@SpringBootConfiguration
@EnableAutoConfiguration(exclude = ErrorMvcAutoConfiguration.class)
@EnableConfigurationProperties(SandboxProperties.class)
@ComponentScan(basePackages = {"io.nexus400.api", "io.nexus400.config", "io.nexus400.parity", "io.nexus400.query"},
        excludeFilters = @Filter(type = FilterType.CUSTOM, classes = TypeExcludeFilter.class))
@Import({ReferenceConfiguration.class, NativeConfiguration.class})
public class Nexus400Application {

    public static void main(String[] arguments) {
        if (arguments.length > 0 && Migration.COMMAND.equals(arguments[0])) {
            Migration.run(arguments);
            return;
        }
        ConfigurableApplicationContext context = SpringApplication.run(Nexus400Application.class, arguments);
        if (context.getEnvironment().containsProperty(ParityConfiguration.OUTPUT_DIRECTORY)) {
            System.exit(SpringApplication.exit(context));
        }
    }
}
