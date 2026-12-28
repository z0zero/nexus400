package io.nexus400.query.cash;

import io.nexus400.query.CodePatterns;
import jakarta.validation.constraints.Pattern;
import java.time.LocalDate;

/**
 * Search criteria.
 *
 * @param businessDate null for the current business date
 * @param user owner of the till, null for everybody
 */
public record TillFilter(LocalDate businessDate, @Pattern(regexp = CodePatterns.USER) String user) {

    public TillFilter ownedBy(String owner) {
        return new TillFilter(businessDate, owner);
    }
}
