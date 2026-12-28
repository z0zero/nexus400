package io.nexus400.reference.risk;

import java.math.BigDecimal;
import java.util.Map;

/** The limits of all rules, taken from one reading of the parameters, so that no change can fall between two rules of one posting. */
record Thresholds(BigDecimal largeCash, int velocity, BigDecimal reactivated, BigDecimal highRiskCustomer) {

    static Thresholds of(Map<String, String> parameters) {
        return new Thresholds(new BigDecimal(parameters.get("risk.largeCash.idr")),
                Integer.parseInt(parameters.get("risk.velocity.count")),
                new BigDecimal(parameters.get("risk.reactivated.idr")),
                new BigDecimal(parameters.get("risk.highRiskCif.idr")));
    }
}
