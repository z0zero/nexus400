package io.nexus400.reference.ledger;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.ChannelLimit;
import io.nexus400.core.command.Channel;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Money;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Per-transaction and daily limits of a channel. The caller holds the account lock, so check and usage cannot race. */
@Repository
public class ChannelLimits {

    private final JdbcClient jdbc;
    private final Catalog catalog;

    ChannelLimits(JdbcClient jdbc, Catalog catalog) {
        this.jdbc = jdbc;
        this.catalog = catalog;
    }

    public void check(Channel channel, Operation operation, LocalDate businessDate, Account account, BigDecimal amount) {
        Optional<ChannelLimit> rule = catalog.channelLimit(channel.code(), operation.name(), account.currency());
        if (rule.isPresent()) {
            check(rule.get(), channel, businessDate, account, amount);
        } else if (channel.selfService()) {
            throw new NxException(ErrorCode.LIMIT_TXN_EXCEEDED, "amount", "No limit is set for " + account.currency() + ".");
        }
    }

    private void check(ChannelLimit limit, Channel channel, LocalDate businessDate, Account account, BigDecimal amount) {
        if (amount.compareTo(limit.perTransaction()) > 0) {
            throw new NxException(ErrorCode.LIMIT_TXN_EXCEEDED, "amount", "Limit " + Money.text(limit.perTransaction()) + ".");
        }
        BigDecimal used = used(account.accountNo(), channel, businessDate);
        if (used.add(amount).compareTo(limit.daily()) > 0) {
            throw new NxException(ErrorCode.LIMIT_DAILY_EXCEEDED, "amount",
                    "Limit " + Money.text(limit.daily()) + ", already used " + Money.text(used) + ".");
        }
    }

    private BigDecimal used(String accountNo, Channel channel, LocalDate businessDate) {
        return jdbc.sql("select amount from channel_usage where account_no = ? and channel = ? and business_date = ?")
                .params(accountNo, channel.code(), businessDate)
                .query(BigDecimal.class)
                .optional()
                .orElse(Money.ZERO);
    }

    void consume(Channel channel, LocalDate businessDate, Map<String, BigDecimal> customerDebits) {
        customerDebits.forEach((accountNo, amount) -> jdbc.sql("""
                        insert into channel_usage (account_no, channel, business_date, amount) values (?, ?, ?, ?)
                        on conflict (account_no, channel, business_date) do update set amount = channel_usage.amount + excluded.amount
                        """)
                .params(accountNo, channel.code(), businessDate, amount)
                .update());
    }
}
