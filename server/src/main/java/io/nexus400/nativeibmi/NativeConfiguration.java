package io.nexus400.nativeibmi;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.query.ReadDatabase;
import io.nexus400.sandbox.SandboxControl;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBooleanProperty;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.TypeExcludeFilter;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.ComponentScan.Filter;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.FilterType;

/** Brings the adapter to the RPG programs on IBM i. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "nexus.engine", havingValue = "native")
@EnableConfigurationProperties(NativeProperties.class)
@ComponentScan(excludeFilters = @Filter(type = FilterType.CUSTOM, classes = TypeExcludeFilter.class))
public class NativeConfiguration {

    @Bean
    NativeConnections nativeConnections(NativeProperties properties) {
        return NativeConnections.of(properties);
    }

    @Bean
    @ConditionalOnBooleanProperty({"nexus.sandbox.enabled", "nexus.native.reset.enabled"})
    SandboxControl nativeSandbox(NativeProperties properties, NativeConnections connections, ReadDatabase database, Catalog catalog) {
        return new NativeSandbox(new RemoteSandboxPrograms(properties), connections, database, catalog);
    }
}
