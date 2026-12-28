package io.nexus400.reference.accrual;

import java.math.BigDecimal;

/**
 * Interest that the end of day found for one account.
 *
 * @param days days that earned the accrued interest
 * @param accrued interest of these days, with six decimals
 * @param runningTotal interest the account has earned and not received yet
 * @param posted the rounded running total, which is what GL 2100 holds after this accrual
 * @param postedBefore what GL 2100 held for the account until now
 */
public record DailyInterest(String accountNo, BigDecimal balance, BigDecimal rate, long days, BigDecimal accrued, BigDecimal runningTotal,
        BigDecimal posted, BigDecimal postedBefore) {

    BigDecimal postedDelta() {
        return posted.subtract(postedBefore);
    }
}
