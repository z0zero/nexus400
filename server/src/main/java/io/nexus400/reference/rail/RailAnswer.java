package io.nexus400.reference.rail;

/** What a payment rail says about an order. */
public enum RailAnswer {
    ACCEPTED("Accepted by the synthetic rail"),
    REJECTED("Rejected by the synthetic rail"),
    NO_ANSWER("The synthetic rail did not answer in time");

    private final String message;

    RailAnswer(String message) {
        this.message = message;
    }

    public String message() {
        return message;
    }
}
