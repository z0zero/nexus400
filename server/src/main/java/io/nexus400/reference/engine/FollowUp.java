package io.nexus400.reference.engine;

import java.util.Map;
import java.util.function.Supplier;

/**
 * Work that may start only after the command's transaction has committed, such as calling a payment rail.
 *
 * <p>The external call runs outside any transaction. The supplier it returns runs in a new transaction and yields the result
 * fields that changed. They are merged into the answer and into the stored result; an empty map leaves both alone. If either part
 * fails, the committed first stage remains the answer.
 */
@FunctionalInterface
public interface FollowUp {

    Supplier<Map<String, String>> call();
}
