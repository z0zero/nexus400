package io.nexus400.reference.engine;

import java.util.function.Supplier;

/**
 * Work that may start only after the command's transaction has committed, such as calling a payment rail.
 *
 * <p>The external call runs outside any transaction. The supplier it returns runs in a new transaction and yields the final
 * effect, which replaces the stored result. If either part fails, the committed first stage remains the answer.
 */
@FunctionalInterface
public interface FollowUp {

    Supplier<Effect> call();
}
