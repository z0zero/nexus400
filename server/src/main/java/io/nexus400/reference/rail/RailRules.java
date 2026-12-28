package io.nexus400.reference.rail;

import io.nexus400.core.catalog.Rail;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Money;
import java.math.BigDecimal;

/** Checks that every payment over a rail has in common. */
public final class RailRules {

    private RailRules() {
    }

    public static void requireInRange(BigDecimal amount, Rail rail, String field) {
        if (amount.compareTo(rail.minAmount()) < 0 || amount.compareTo(rail.maxAmount()) > 0) {
            throw new NxException(ErrorCode.RAIL_AMOUNT_RANGE, field,
                    rail.name() + " takes " + Money.text(rail.minAmount()) + " to " + Money.text(rail.maxAmount()) + ".");
        }
    }
}
