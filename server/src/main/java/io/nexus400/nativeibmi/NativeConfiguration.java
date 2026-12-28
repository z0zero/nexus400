package io.nexus400.nativeibmi;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.TypeExcludeFilter;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.ComponentScan.Filter;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.FilterType;

/** Brings the adapter to the RPG service programs on IBM i. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "nexus.engine", havingValue = "native")
@ComponentScan(excludeFilters = @Filter(type = FilterType.CUSTOM, classes = TypeExcludeFilter.class))
public class NativeConfiguration {
}
