package io.nexus400.query.fx;

import com.fasterxml.jackson.annotation.JsonUnwrapped;

/** @param usable whether a deal on the requested date may use the rate */
public record FxRate(@JsonUnwrapped FxRateRecord rate, boolean usable) {
}
