package io.nexus400.reference.engine;

import java.util.function.Supplier;

/**
 * A command that passed its checks.
 *
 * @param terms null only for operations whose approval policy is NEVER
 * @param posting applies the effect in the current transaction
 */
public record Prepared(ApprovalTerms terms, Supplier<Effect> posting) {

    public static Prepared direct(Supplier<Effect> posting) {
        return new Prepared(null, posting);
    }

    public Effect post() {
        return posting.get();
    }
}
