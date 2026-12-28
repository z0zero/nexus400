package io.nexus400.reference;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.Configuration;

/** Brings the Java and PostgreSQL engine with everything it owns. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "nexus.engine", havingValue = "reference", matchIfMissing = true)
@ComponentScan
public class ReferenceConfiguration {
}
