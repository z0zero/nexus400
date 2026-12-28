package io.nexus400.core.money;

import java.math.BigDecimal;
import java.math.RoundingMode;

/** The three rounding functions of the engine contract. All of them round half away from zero. */
public final class Rounding {

    private Rounding() {
    }

    /** Rounds to the posting scale of the currency and keeps the storage scale of two decimals. */
    public static BigDecimal round(BigDecimal value, Currency currency) {
        return value.setScale(currency.postingScale(), RoundingMode.HALF_UP).setScale(Money.STORAGE_SCALE, RoundingMode.UNNECESSARY);
    }

    public static BigDecimal round6(BigDecimal value) {
        return value.setScale(6, RoundingMode.HALF_UP);
    }

    public static BigDecimal round12(BigDecimal value) {
        return value.setScale(12, RoundingMode.HALF_UP);
    }
}
