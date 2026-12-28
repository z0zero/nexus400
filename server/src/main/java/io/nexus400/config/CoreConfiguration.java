package io.nexus400.config;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.CatalogLoader;
import io.nexus400.core.platform.Release;
import java.time.ZoneOffset;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.info.BuildProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

/** Beans that belong to no engine. */
@Configuration(proxyBeanMethods = false)
class CoreConfiguration {

    private static final String NOT_RECORDED = "unknown";

    @Bean
    Catalog catalog() {
        return CatalogLoader.load();
    }

    @Bean
    PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    /** The build information is missing when the server is started from an IDE without Maven. */
    @Bean
    Release release(ObjectProvider<BuildProperties> buildInfo) {
        BuildProperties build = buildInfo.getIfAvailable();
        if (build == null) {
            return new Release(NOT_RECORDED, null, null);
        }
        String commit = build.get("commit");
        return new Release(build.getVersion(), NOT_RECORDED.equals(commit) ? null : commit,
                build.getTime() == null ? null : build.getTime().atOffset(ZoneOffset.UTC));
    }
}
