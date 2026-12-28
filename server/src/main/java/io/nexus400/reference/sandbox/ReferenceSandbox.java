package io.nexus400.reference.sandbox;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.reference.day.BusinessDayStore;
import io.nexus400.reference.engine.TransactionRetry;
import io.nexus400.reference.engine.TransactionRetry.Attempts;
import io.nexus400.reference.fault.FaultPoints;
import io.nexus400.sandbox.CoreSeed;
import io.nexus400.sandbox.FaultPoint;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.sandbox.SandboxProperties;
import io.nexus400.sandbox.SeedOverrides;
import io.nexus400.sandbox.SeedPosition;
import java.time.LocalDate;
import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBooleanProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/** Loads and reloads the synthetic bank. A reset is one transaction: other sessions see the old bank or the new one. */
@Component
@ConditionalOnBooleanProperty("nexus.sandbox.enabled")
class ReferenceSandbox implements SandboxControl {

    private static final long SEEDING_LOCK = 400_400;

    private final JdbcClient jdbc;
    private final TransactionRetry retry;
    private final SeedLoader loader;
    private final BusinessDayStore days;
    private final FaultPoints faults;
    private final Catalog catalog;
    private final CoreSeed seed = CoreSeed.load();
    private final String passwordHash;

    ReferenceSandbox(JdbcClient jdbc, TransactionRetry retry, SeedLoader loader, BusinessDayStore days, FaultPoints faults,
            Catalog catalog, SandboxProperties properties, PasswordEncoder passwords) {
        this.jdbc = jdbc;
        this.retry = retry;
        this.loader = loader;
        this.days = days;
        this.faults = faults;
        this.catalog = catalog;
        this.passwordHash = passwords.encode(properties.demoPassword());
    }

    @Override
    public SeedPosition reset(SeedOverrides overrides) {
        LocalDate openingDay = seed.openingDay(overrides, catalog.calendar());
        faults.clear();
        return retry.run(new Attempts(), () -> {
            takeSeedingLock();
            return replaceData(openingDay);
        });
    }

    /** Seeds a fresh database. An existing bank stays as it is, except that its staff take over the configured password. */
    void open() {
        if (!jdbc.sql("select is_sandbox()").query(Boolean.class).single()) {
            throw new IllegalStateException("The database is not marked as a sandbox, so no reset would work. A restored database gets "
                    + "the mark from its owner. See server/docs/operation.md.");
        }
        retry.run(new Attempts(), () -> {
            takeSeedingLock();
            if (days.find().isEmpty()) {
                return replaceData(seed.businessDate());
            }
            SeedPosition position = position();
            jdbc.sql("update app_user set password_hash = ?").param(passwordHash).update();
            return position;
        });
    }

    private void takeSeedingLock() {
        jdbc.sql("select pg_advisory_xact_lock(?)").param(SEEDING_LOCK).query((row, number) -> number).single();
    }

    private SeedPosition replaceData(LocalDate openingDay) {
        jdbc.sql("select sandbox_truncate()").query((row, number) -> number).single();
        loader.load(seed, openingDay, passwordHash);
        jdbc.sql("insert into sandbox_seed (name, last_journal_no) select ?, max(journal_no) from journal").param(seed.name()).update();
        return position();
    }

    private SeedPosition position() {
        return jdbc.sql("""
                        select s.name as seed, d.business_date, d.state as day_state, s.last_journal_no
                        from sandbox_seed s cross join business_day d
                        """)
                .query(SeedPosition.class)
                .single();
    }

    @Override
    public long lastSeededJournal() {
        return position().lastJournalNo();
    }

    @Override
    public void arm(FaultPoint point, int remaining) {
        faults.arm(point, remaining);
    }

    @Override
    public Map<FaultPoint, Integer> faults() {
        return faults.armed();
    }
}
