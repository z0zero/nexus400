package io.nexus400.parity;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;

/** Turns the server into a one-off parity run when an output directory is given. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(ParityConfiguration.OUTPUT_DIRECTORY)
@Import({ScenarioRunner.class, ParityCheck.class, ParityRun.class})
public class ParityConfiguration {

    public static final String OUTPUT_DIRECTORY = "nexus.parity.output-dir";
}
