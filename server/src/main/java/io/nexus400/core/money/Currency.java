package io.nexus400.core.money;

/** A supported currency with the number of decimals its postings may carry. */
public record Currency(String code, String name, int postingScale, String symbol, boolean base) {
}
