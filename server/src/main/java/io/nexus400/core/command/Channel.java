package io.nexus400.core.command;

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

    /** Staff work at a counter or terminal; the synthetic channel identity uses the self-service channels. */
    public boolean fits(UserContext user) {
        return audience == (user.role().service() ? Audience.SERVICE : Audience.STAFF);
    }
}
