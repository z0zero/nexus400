package io.nexus400.core.catalog;

import java.math.BigDecimal;

public record ChannelLimit(String channel, String operation, String currency, BigDecimal perTransaction, BigDecimal daily) {

    public static final String ANY_OPERATION = "*";
}
