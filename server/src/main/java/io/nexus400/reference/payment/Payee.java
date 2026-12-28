package io.nexus400.reference.payment;

/** A biller or QRIS merchant that takes payments from customers. */
record Payee(String code, String name) {
}
