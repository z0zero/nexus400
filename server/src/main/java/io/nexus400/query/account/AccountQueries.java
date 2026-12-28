package io.nexus400.query.account;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.Product;
import io.nexus400.core.money.Money;
import io.nexus400.query.ReadDatabase;
import java.util.Optional;
import org.springframework.stereotype.Repository;

@Repository
public class AccountQueries {

    private final ReadDatabase database;
    private final Catalog catalog;

    AccountQueries(ReadDatabase database, Catalog catalog) {
        this.database = database;
        this.catalog = catalog;
    }

    public Optional<AccountDetail> find(String accountNo) {
        return database.read(jdbc -> jdbc.sql("select " + AccountSummary.COLUMNS + " from v_account where account_no = ?")
                        .param(accountNo)
                        .query(AccountSummary.class)
                        .optional())
                .map(this::detail);
    }

    private AccountDetail detail(AccountSummary account) {
        Product product = catalog.product(account.productCode());
        return new AccountDetail(account, product.name(), catalog.branch(account.branch()).name(),
                product.minBalance() == null ? Money.ZERO : product.minBalance());
    }
}
