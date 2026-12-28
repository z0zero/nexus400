package io.nexus400.reference.sandbox;

import org.springframework.beans.factory.InitializingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBooleanProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** Keeps a server without the sandbox away from a sandbox database, whose staff all sign in with one published password. */
@Component
@ConditionalOnBooleanProperty(name = "nexus.sandbox.enabled", havingValue = false, matchIfMissing = true)
class SyntheticBankGuard implements InitializingBean {

    private final JdbcClient jdbc;

    SyntheticBankGuard(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void afterPropertiesSet() {
        if (holdsSyntheticBank()) {
            throw new IllegalStateException("The database holds the synthetic bank of the sandbox. Activate the profile 'sandbox' or "
                    + "configure another database.");
        }
    }

    private boolean holdsSyntheticBank() {
        return jdbc.sql("select to_regclass('sandbox_seed') is not null").query(Boolean.class).single()
                && jdbc.sql("select exists (select 1 from sandbox_seed)").query(Boolean.class).single();
    }
}
