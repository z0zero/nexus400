package io.nexus400.reference.ledger;

public enum Side {
    D,
    C;

    public Side opposite() {
        return this == D ? C : D;
    }
}
