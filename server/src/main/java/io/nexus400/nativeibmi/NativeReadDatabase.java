package io.nexus400.nativeibmi;

import io.nexus400.query.ReadDatabase;
import java.util.function.Function;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class NativeReadDatabase implements ReadDatabase {

    @Override
    public <T> T read(Function<JdbcClient, T> queries) {
        throw NativeUnavailable.refusal();
    }
}
