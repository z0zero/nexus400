package io.nexus400.core.catalog;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.math.BigDecimal;
import java.util.List;

/** Product terms. Attributes that do not apply to the kind are null. */
public record Product(
        String code,
        String name,
        @JsonProperty("class") String accountClass,
        ProductKind kind,
        String controlGl,
        List<String> currencies,
        BigDecimal minBalance,
        BigDecimal monthlyFee,
        Integer inactiveAfterDays,
        Integer dormantAfterDays,
        List<RateTier> rateTiers,
        Integer termMonths,
        BigDecimal minPlacement,
        BigDecimal rate,
        BigDecimal minPrincipal,
        BigDecimal maxPrincipal,
        Integer minTermMonths,
        Integer maxTermMonths,
        BigDecimal penaltyRate,
        BigDecimal provisionFeeRate) {

    public record RateTier(BigDecimal minBalance, BigDecimal rate) {
    }
}
