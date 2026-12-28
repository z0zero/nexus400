package io.nexus400.api.security;

import static java.nio.charset.StandardCharsets.UTF_8;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.UserContext;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;
import org.springframework.stereotype.Component;

/**
 * Issues and reads session tokens.
 *
 * <p>A token carries the identity itself. A request therefore needs no user lookup, and a signed-in user can still ask for the
 * system state while the database is away. The price is that a changed role applies at the next sign-in.
 */
@Component
class SessionTokens {

    record Session(String token, Instant expiresAt) {
    }

    private static final String ISSUER = "nexus400";
    private static final String NAME = "name";
    private static final String ROLE = "role";
    private static final String BRANCH = "branch";

    private final SecurityProperties properties;
    private final Catalog catalog;
    private final NimbusJwtEncoder encoder;
    private final NimbusJwtDecoder decoder;

    SessionTokens(SecurityProperties properties, Catalog catalog) {
        this.properties = properties;
        this.catalog = catalog;
        SecretKey key = key(properties);
        this.encoder = NimbusJwtEncoder.withSecretKey(key).algorithm(MacAlgorithm.HS256).build();
        this.decoder = NimbusJwtDecoder.withSecretKey(key).macAlgorithm(MacAlgorithm.HS256).build();
        this.decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(ISSUER));
    }

    private static SecretKey key(SecurityProperties properties) {
        byte[] bytes = new byte[32];
        if (properties.hasSecret()) {
            bytes = properties.jwtSecret().getBytes(UTF_8);
        } else {
            new SecureRandom().nextBytes(bytes);
        }
        return new SecretKeySpec(bytes, "HmacSHA256");
    }

    Session issue(UserContext user) {
        Instant now = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        Instant expiry = now.plus(properties.tokenLifetime());
        JwtClaimsSet claims = JwtClaimsSet.builder()
                .issuer(ISSUER)
                .subject(user.userId())
                .issuedAt(now)
                .expiresAt(expiry)
                .claim(NAME, user.name())
                .claim(ROLE, user.role().code())
                .claim(BRANCH, user.branch())
                .build();
        JwtEncoderParameters parameters = JwtEncoderParameters.from(JwsHeader.with(MacAlgorithm.HS256).build(), claims);
        return new Session(encoder.encode(parameters).getTokenValue(), expiry);
    }

    UserContext user(Jwt token) {
        return new UserContext(token.getSubject(), token.getClaimAsString(NAME), catalog.role(token.getClaimAsString(ROLE)),
                token.getClaimAsString(BRANCH));
    }

    JwtDecoder decoder() {
        return decoder;
    }
}
