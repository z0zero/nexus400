package io.nexus400.support;

import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import tools.jackson.databind.JsonNode;

/** Fields of every entry of a list, which is how most tests look at a collection. */
public final class Items {

    private Items() {
    }

    /** From the page envelope of a collection. */
    public static List<String> of(Api.Answer page, String field) {
        return of(page, "items", field);
    }

    public static List<String> of(Api.Answer answer, String list, String field) {
        return answer.body().required(list).valueStream().map(item -> item.required(field).asString()).toList();
    }

    /** Several fields of every entry of a page, separated by blanks. */
    public static List<String> rows(Api.Answer page, String... fields) {
        return rows(page.expect(200).body().required("items"), fields);
    }

    public static List<String> rows(JsonNode list, String... fields) {
        return list.valueStream()
                .map(item -> Stream.of(fields).map(field -> item.required(field).asString()).collect(Collectors.joining(" ")))
                .toList();
    }
}
