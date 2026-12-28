package io.nexus400.api.security;

import io.nexus400.core.command.UserContext;
import org.springframework.security.authentication.AbstractAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;

/** A signed-in identity. Its authorities are the permissions of its role. */
class StaffAuthentication extends AbstractAuthenticationToken {

    private static final long serialVersionUID = 1L;

    private final transient UserContext user;

    StaffAuthentication(UserContext user) {
        super(user.role().permissions().stream().map(SimpleGrantedAuthority::new).toList());
        this.user = user;
        setAuthenticated(true);
    }

    @Override
    public UserContext getPrincipal() {
        return user;
    }

    @Override
    public Object getCredentials() {
        return null;
    }
}
