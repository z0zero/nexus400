package io.nexus400.query;

import java.util.List;
import java.util.function.Function;

/** One page of a collection in the envelope of the contract. */
public record PageResult<T>(List<T> items, int page, int size, long total) {

    public <R> PageResult<R> map(Function<? super T, ? extends R> change) {
        return new PageResult<>(items.stream().<R>map(change).toList(), page, size, total);
    }
}
