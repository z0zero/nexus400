package io.nexus400.core.catalog;

public enum ProductKind {
    SAVINGS,
    GIRO,
    TERM_DEPOSIT,
    LOAN;

    /** Only these kinds take part in customer transactions; the others move through their own operations. */
    public boolean transactional() {
        return this == SAVINGS || this == GIRO;
    }
}
