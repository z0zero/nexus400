package io.nexus400.core.catalog;

public record TxnCode(String code, String name, boolean customerInitiated, boolean reversible) {
}
