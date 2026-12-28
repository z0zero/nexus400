package io.nexus400.api.error;

import io.nexus400.core.command.ExecutionMode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.tomcat.servlet.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.LocaleResolver;

/** Puts the error report in front of the one of Tomcat. It belongs to the host, because a malformed address matches no application. */
@Component
class ContainerErrorCustomizer implements WebServerFactoryCustomizer<TomcatServletWebServerFactory> {

    private final ErrorResponses responses;
    private final ErrorWriter writer;
    private final LocaleResolver locales;
    private final ExecutionMode mode;

    ContainerErrorCustomizer(ErrorResponses responses, ErrorWriter writer, LocaleResolver locales,
            @Value("${nexus.engine}") ExecutionMode mode) {
        this.responses = responses;
        this.writer = writer;
        this.locales = locales;
        this.mode = mode;
    }

    @Override
    public void customize(TomcatServletWebServerFactory factory) {
        factory.addContextCustomizers(context -> context.getParent().getPipeline()
                .addValve(new ContainerErrors(responses, writer, locales, mode)));
    }
}
