package io.nexus400.reference.ledger;

public enum Restriction {
    NONE,
    DEBIT,
    CREDIT,
    ALL;

    public boolean blocksDebit() {
        return this == DEBIT || this == ALL;
    }

    public boolean blocksCredit() {
        return this == CREDIT || this == ALL;
    }
}
