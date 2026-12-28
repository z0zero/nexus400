package io.nexus400.core.catalog;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.math.BigDecimal;

public record Rail(@JsonProperty("rail") String code, String name, String settlementGl, BigDecimal minAmount, BigDecimal maxAmount,
        BigDecimal fee) {
}
