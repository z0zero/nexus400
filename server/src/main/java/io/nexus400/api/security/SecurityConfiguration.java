package io.nexus400.api.security;

import io.nexus400.api.command.CommandEnvelope;
import io.nexus400.api.command.UnauthenticatedCommands;
import io.nexus400.api.error.ErrorResponses;
import io.nexus400.api.error.ErrorWriter;
import io.nexus400.core.error.ErrorCode;
import jakarta.servlet.http.HttpServletRequest;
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
import org.springframework.security.oauth2.server.resource.web.BearerTokenResolver;
import org.springframework.security.oauth2.server.resource.web.DefaultBearerTokenResolver;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.security.web.firewall.HttpFirewall;
import org.springframework.security.web.firewall.StrictHttpFirewall;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.web.servlet.LocaleResolver;

/**
 * Everything is closed unless opened here. Routes decide who is signed in; each query method names its permission, and commands
 * are judged by the engine, so that the 5250 path and the REST path share one rule.
 */
@Configuration(proxyBeanMethods = false)
@EnableMethodSecurity
@EnableConfigurationProperties(SecurityProperties.class)
class SecurityConfiguration {

    private static final RequestMatcher SIGN_IN = PathPatternRequestMatcher.pathPattern(HttpMethod.POST, "/api/v1/auth/login");
    private static final BearerTokenResolver BEARER = new DefaultBearerTokenResolver();

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, SessionTokens tokens, AuthenticationEntryPoint signInRequired,
            AccessDeniedHandler forbidden) {
        return http
                .authorizeHttpRequests(requests -> requests
                        .requestMatchers(EndpointRequest.to("health", "info", "prometheus")).permitAll()
                        .requestMatchers(SIGN_IN).permitAll()
                        // A sandbox request has a body, which nobody else should be able to have read.
                        .requestMatchers("/api/v1/sandbox/**").hasAuthority("sandbox:control")
                        .requestMatchers("/api/**").authenticated()
                        .anyRequest().denyAll())
                .oauth2ResourceServer(server -> server
                        .bearerTokenResolver(SecurityConfiguration::tokenUnlessSigningIn)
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

    /** The engine judges the values of its headers, so that a command with a bad key is answered as a command. */
    @Bean
    HttpFirewall firewall() {
        StrictHttpFirewall firewall = new StrictHttpFirewall();
        firewall.setAllowedHeaderValues(value -> true);
        return firewall;
    }

    /** A browser may still send the token of its last session. It must not stand in the way of the next sign-in. */
    private static String tokenUnlessSigningIn(HttpServletRequest request) {
        return SIGN_IN.matches(request) ? null : BEARER.resolve(request);
    }

    @Bean
    AuthenticationEntryPoint signInRequired(ErrorResponses responses, UnauthenticatedCommands commands, ErrorWriter writer,
            LocaleResolver locales) {
        return (request, response, failure) -> {
            Locale locale = locales.resolveLocale(request);
            ResponseEntity<?> answer = responses.of(ErrorCode.UNAUTHENTICATED, null, null, locale);
            Optional<CommandEnvelope> refused = commands.refuse(request, locale);
            writer.write(response, refused.isPresent() ? ResponseEntity.status(answer.getStatusCode()).body(refused.get()) : answer);
        };
    }

    @Bean
    AccessDeniedHandler forbidden(ErrorResponses responses, ErrorWriter writer, LocaleResolver locales) {
        return (request, response, refusal) ->
                writer.write(response, responses.of(ErrorCode.FORBIDDEN, null, null, locales.resolveLocale(request)));
    }
}
