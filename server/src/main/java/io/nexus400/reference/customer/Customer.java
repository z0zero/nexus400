package io.nexus400.reference.customer;

/** A customer file under lock. */
public record Customer(String cifNo, String branch, boolean active) {
}
