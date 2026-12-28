package io.nexus400.api.security;

import io.nexus400.api.command.CommandEnvelope;
import io.nexus400.api.command.UnauthenticatedCommands;
import io.nexus400.api.error.ErrorResponses;
import io.nexus400.api.error.ErrorWriter;
import io.nexus400.api.error.HttpError;
import io.nexus400.core.error.ErrorCode;
import java.util.Locale;
import java.util.Optional;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.security.autoconfigure.actuate.web.servlet.EndpointRequest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.web.servlet.LocaleResolver;

/**
 * Everything is closed unless opened here. Routes decide who is signed in; each query method names its permission, and commands
 * are judged by the engine, so that the 5250 path and the REST path share one rule.
 */
@Configuration(proxyBeanMethods = false)
@EnableMethodSecurity
@EnableConfigurationProperties(SecurityProperties.class)
class SecurityConfiguration {

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, SessionTokens tokens, AuthenticationEntryPoint signInRequired,
            AccessDeniedHandler forbidden) {
        return http
                .authorizeHttpRequests(requests -> requests
                        .requestMatchers(EndpointRequest.to("health", "info", "prometheus")).permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/auth/login").permitAll()
                        .requestMatchers("/api/**").authenticated()
                        .anyRequest().denyAll())
                .oauth2ResourceServer(server -> server
                        .jwt(jwt -> jwt.decoder(tokens.decoder())
                                .jwtAuthenticationConverter(token -> new StaffAuthentication(tokens.user(token))))
                        .authenticationEntryPoint(signInRequired)
                        .accessDeniedHandler(forbidden))
                .exceptionHandling(errors -> errors.authenticationEntryPoint(signInRequired).accessDeniedHandler(forbidden))
                .sessionManagement(sessions -> sessions.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                // Tokens travel in a header the browser never adds by itself, so there is no request forgery to defend against.
                .csrf(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .build();
    }

    @Bean
    AuthenticationEntryPoint signInRequired(ErrorResponses responses, UnauthenticatedCommands commands, ErrorWriter writer,
            LocaleResolver locales) {
        return (request, response, failure) -> {
            Locale locale = locales.resolveLocale(request);
            Optional<CommandEnvelope> refused = commands.refuse(request, locale);
            writer.write(response, refused.isPresent()
                    ? ResponseEntity.status(HttpError.UNAUTHENTICATED.definition().http()).body(refused.get())
                    : responses.of(HttpError.UNAUTHENTICATED, locale));
        };
    }

    @Bean
    AccessDeniedHandler forbidden(ErrorResponses responses, ErrorWriter writer, LocaleResolver locales) {
        return (request, response, refusal) ->
                writer.write(response, responses.of(ErrorCode.FORBIDDEN, null, null, locales.resolveLocale(request)));
    }
}
