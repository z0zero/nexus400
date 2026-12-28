package io.nexus400.reference.savings;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.Product;
import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.ledger.AccountStatus;
import io.nexus400.rules.InactivityRules;
import java.time.LocalDate;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** Marks accounts that customers stopped using. The status itself tells a repetition what is done already. */
@Component
class DormancyStep implements BatchStep {

    private final Catalog catalog;
    private final JdbcClient jdbc;

    DormancyStep(Catalog catalog, JdbcClient jdbc) {
        this.catalog = catalog;
        this.jdbc = jdbc;
    }

    @Override
    public StepName name() {
        return StepName.DORMANCY;
    }

    /** Dormancy goes first, so that an account that skipped the inactive stage is not touched twice. */
    @Override
    public Tally run(BatchContext context, Part part) {
        int changed = catalog.products().stream().filter(product -> product.kind().transactional()).mapToInt(product ->
                change(product, Set.of(AccountStatus.ACTIVE, AccountStatus.INACTIVE), AccountStatus.DORMANT,
                        InactivityRules.unusedSince(context.businessDate(), product.dormantAfterDays()))
                + change(product, Set.of(AccountStatus.ACTIVE), AccountStatus.INACTIVE,
                        InactivityRules.unusedSince(context.businessDate(), product.inactiveAfterDays()))).sum();
        return new Tally(changed, 0);
    }

    /** Locks in ascending order first. A customer may be served while the day closes, and a reactivation then has to win. */
    private int change(Product product, Set<AccountStatus> from, AccountStatus to, LocalDate unusedSince) {
        return jdbc.sql("""
                        with unused as (select account_no
                                        from account
                                        where product_code = :product and status in (:from) and last_customer_txn_on <= :unusedSince
                                        order by account_no
                                        for no key update)
                        update account set status = :to where account_no in (select account_no from unused)
                        """)
                .param("product", product.code())
                .param("from", from.stream().map(AccountStatus::name).collect(Collectors.toSet()))
                .param("unusedSince", unusedSince)
                .param("to", to.name())
                .update();
    }
}
