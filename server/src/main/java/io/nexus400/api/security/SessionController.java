package io.nexus400.api.security;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.UserContext;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.identity.StaffDirectory;
import io.nexus400.core.identity.StaffMember;
import io.nexus400.query.CodePatterns;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.OffsetDateTime;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/auth")
class SessionController {

    record LoginRequest(@NotBlank @Size(max = 10) @Pattern(regexp = CodePatterns.TEXT) String userId, @NotBlank @Size(max = 128) String password) {

        @Override
        public String toString() {
            return "LoginRequest[userId=" + userId + "]";
        }
    }

    record Session(String token, OffsetDateTime expiresAt, CurrentUser user) {
    }

    private final StaffDirectory staff;
    private final PasswordEncoder passwords;
    private final SessionTokens tokens;
    private final Catalog catalog;
    private final String unknownUserHash;

    SessionController(StaffDirectory staff, PasswordEncoder passwords, SessionTokens tokens, Catalog catalog) {
        this.staff = staff;
        this.passwords = passwords;
        this.tokens = tokens;
        this.catalog = catalog;
        this.unknownUserHash = passwords.encode("no such user");
    }

    @PostMapping("/login")
    Session login(@Valid @RequestBody LoginRequest request) {
        StaffMember member = staff.find(request.userId()).orElse(null);
        // An unknown user costs the same hash as a known one, so the response time does not tell them apart.
        boolean matches = passwords.matches(request.password(), member == null ? unknownUserHash : member.passwordHash());
        if (member == null || !matches || !member.active()) {
            throw new NxException(ErrorCode.UNAUTHENTICATED);
        }
        SessionTokens.Session session = tokens.issue(member.user());
        return new Session(session.token(), session.expiresAt().atZone(catalog.timeZone()).toOffsetDateTime(),
                CurrentUser.of(member.user(), catalog));
    }

    @GetMapping("/me")
    @PreAuthorize("isAuthenticated()")
    CurrentUser me(@AuthenticationPrincipal UserContext user) {
        return CurrentUser.of(user, catalog);
    }
}
