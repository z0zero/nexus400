package io.nexus400.reference.batch;

import java.util.List;

/**
 * Work of one batch step. Register an implementation as a Spring component and the batch runner finds it.
 *
 * <p>Every part runs in a transaction of its own that also updates the step record. A batch that stopped is started again and
 * then repeats the unfinished step from its first part, so each effect needs a unique marker in the database.
 */
public interface BatchStep {

    /** A share of the work that commits on its own, or the whole bank when both values are null. */
    record Part(String branch, String currency) {
        public static final Part WHOLE_BANK = new Part(null, null);
    }

    /** What a part did. Work that an earlier attempt completed is not counted again. */
    record Tally(int items, int journals) {
    }

    StepName name();

    default List<Part> parts(BatchContext context) {
        return List.of(Part.WHOLE_BANK);
    }

    Tally run(BatchContext context, Part part);
}
