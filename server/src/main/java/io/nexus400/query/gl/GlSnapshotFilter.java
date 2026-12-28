package io.nexus400.query.gl;

import io.nexus400.core.catalog.BatchKind;
import java.time.LocalDate;

/** Every criterion is optional. */
public record GlSnapshotFilter(LocalDate businessDate, BatchKind kind, String branch, String gl, String currency) {
}
