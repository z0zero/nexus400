package io.nexus400.query;

import java.util.List;

/** One page of a collection in the envelope of the contract. */
public record PageResult<T>(List<T> items, int page, int size, long total) {
}
