package io.nexus400.query.request;

import io.nexus400.query.ReadDatabase;
import java.util.Optional;
import org.springframework.stereotype.Repository;

@Repository
public class RequestQueries {

    private final ReadDatabase database;

    RequestQueries(ReadDatabase database) {
        this.database = database;
    }

    /** The stored result envelope of the user's own request key. */
    public Optional<String> findResult(String requestKey, String userId) {
        return database.read(jdbc -> jdbc.sql("select result_json from v_request where request_key = ? and user_id = ?")
                .params(requestKey, userId)
                .query(String.class)
                .optional());
    }
}
