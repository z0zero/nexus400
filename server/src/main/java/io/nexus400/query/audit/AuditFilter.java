package io.nexus400.query.audit;

import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.query.CodePatterns;
import jakarta.validation.constraints.Pattern;
import java.time.LocalDate;

/**
 * Search criteria. Absent ones are null.
 *
 * @param from first business date
 * @param to last business date
 */
public record AuditFilter(LocalDate from, LocalDate to, @Pattern(regexp = CodePatterns.USER) String user, Operation operation,
        CommandStatus outcome) {
}
