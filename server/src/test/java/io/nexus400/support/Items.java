package io.nexus400.support;

import java.util.List;

/** One field of every entry of a list, which is how most tests look at a collection. */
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
}
