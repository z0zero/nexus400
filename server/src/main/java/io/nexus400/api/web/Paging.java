package io.nexus400.api.web;

import io.nexus400.query.PageRequest;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

/** The page parameters every collection accepts. */
public record Paging(@Min(0) Integer page, @Min(1) @Max(200) Integer size) {

    private static final int DEFAULT_SIZE = 20;

    public PageRequest request() {
        return new PageRequest(page == null ? 0 : page, size == null ? DEFAULT_SIZE : size);
    }
}
