package io.nexus400.reference.rail;

/** The way out of the bank. It is called outside any transaction, after the outgoing journal has committed. */
public interface RailAdapter {

    RailAnswer send(PaymentOrder order);
}
