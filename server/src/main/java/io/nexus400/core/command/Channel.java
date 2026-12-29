package io.nexus400.core.command;

import io.nexus400.core.catalog.OperationDefinition;
import java.util.Arrays;
import java.util.Optional;

/** Entry channels. BATCH is reserved for postings of the bank itself and is never accepted from outside. */
public enum Channel {
    TELLER("TELLER", Audience.STAFF),
    TERMINAL_5250("5250", Audience.STAFF),
    WEB("WEB", Audience.SERVICE),
    MOBILE("MOBILE", Audience.SERVICE),
    ATM("ATM", Audience.SERVICE),
    RAIL("RAIL", Audience.SERVICE),
    BATCH("BATCH", Audience.INTERNAL);

    private enum Audience { STAFF, SERVICE, INTERNAL }

    private final String code;
    private final Audience audience;

    Channel(String code, Audience audience) {
        this.code = code;
        this.audience = audience;
    }

    public static Optional<Channel> find(String code) {
        return Arrays.stream(values()).filter(channel -> channel.code.equals(code)).findFirst();
    }

    public String code() {
        return code;
    }

    /** Staff work at a counter or terminal; the service identity uses only the channels its operation is open on. */
    public boolean fits(UserContext user, OperationDefinition operation) {
        return user.role().service() ? operation.serviceChannels().contains(code) : audience == Audience.STAFF;
    }

    /** Customers serve themselves on these channels, so every debit needs a matching limit rule. */
    public boolean selfService() {
        return this == WEB || this == MOBILE || this == ATM;
    }
}
