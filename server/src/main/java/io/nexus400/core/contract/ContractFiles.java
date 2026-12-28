package io.nexus400.core.contract;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

/** Access to the contract files on the classpath. */
public final class ContractFiles {

    /** Absent flags in the contract files mean false. */
    private static final JsonMapper MAPPER = JsonMapper.builder()
            .disable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
            .build();

    private ContractFiles() {
    }

    public static <T> T read(String path, Class<T> type) {
        String resource = "/contracts/" + path;
        try (InputStream stream = ContractFiles.class.getResourceAsStream(resource)) {
            if (stream == null) {
                throw new IllegalStateException("Contract file is not packaged: " + resource);
            }
            return MAPPER.readValue(stream, type);
        } catch (IOException failure) {
            throw new UncheckedIOException("Cannot read " + resource, failure);
        }
    }
}
