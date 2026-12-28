package io.nexus400.config;

import java.util.Set;
import org.springframework.boot.autoconfigure.AutoConfigurationImportFilter;
import org.springframework.boot.autoconfigure.AutoConfigurationMetadata;
import org.springframework.boot.flyway.autoconfigure.FlywayAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration;
import org.springframework.context.EnvironmentAware;
import org.springframework.core.env.Environment;

/** Keeps the PostgreSQL data source and its migrations out of a server that runs the native engine. */
class EngineAutoConfigurationFilter implements AutoConfigurationImportFilter, EnvironmentAware {

    private static final Set<String> REFERENCE_ONLY = Set.of(DataSourceAutoConfiguration.class.getName(),
            FlywayAutoConfiguration.class.getName());

    private boolean nativeEngine;

    @Override
    public void setEnvironment(Environment environment) {
        this.nativeEngine = "native".equals(environment.getProperty("nexus.engine"));
    }

    /** Candidates another filter already removed arrive as null. */
    @Override
    public boolean[] match(String[] candidates, AutoConfigurationMetadata metadata) {
        boolean[] keep = new boolean[candidates.length];
        for (int index = 0; index < candidates.length; index++) {
            keep[index] = candidates[index] != null && !(nativeEngine && REFERENCE_ONLY.contains(candidates[index]));
        }
        return keep;
    }
}
