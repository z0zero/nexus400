package io.nexus400.reference;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.TypeExcludeFilter;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.ComponentScan.Filter;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.FilterType;

/** Brings the Java and PostgreSQL engine with everything it owns. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "nexus.engine", havingValue = "reference", matchIfMissing = true)
@ComponentScan(excludeFilters = @Filter(type = FilterType.CUSTOM, classes = TypeExcludeFilter.class))
public class ReferenceConfiguration {
}
