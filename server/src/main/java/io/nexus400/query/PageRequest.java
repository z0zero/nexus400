package io.nexus400.query;

/** @param number zero-based */
public record PageRequest(int number, int size) {

    long offset() {
        return (long) number * size;
    }
}
