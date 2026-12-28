package io.nexus400.reference.savings;

import io.nexus400.core.catalog.BatchKind;
import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.BatchStep.Part;
import io.nexus400.reference.batch.BatchStep.Tally;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import org.springframework.boot.test.context.TestComponent;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs a single step the way the batch runner does, one transaction per part, without the batch around it. */
@TestComponent
public class StepDriver {

    private final TransactionTemplate transactions;

    StepDriver(PlatformTransactionManager transactionManager) {
        this.transactions = new TransactionTemplate(transactionManager);
    }

    private static BatchContext context(LocalDate date) {
        return new BatchContext("BR0", BatchKind.EOD, date, "test");
    }

    public List<Part> parts(BatchStep step, LocalDate date) {
        return step.parts(context(date));
    }

    public Tally run(BatchStep step, LocalDate date, Part part) {
        return Objects.requireNonNull(transactions.execute(status -> step.run(context(date), part)));
    }

    /** Runs all parts and returns their total. */
    public Tally run(BatchStep step, LocalDate date) {
        return parts(step, date).stream().map(part -> run(step, date, part))
                .reduce(new Tally(0, 0), (total, tally) -> new Tally(total.items() + tally.items(), total.journals() + tally.journals()));
    }
}
