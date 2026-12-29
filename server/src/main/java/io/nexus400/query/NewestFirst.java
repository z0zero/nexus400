package io.nexus400.query;

/** Order of records whose identifier is a prefix and a running number, such as {@code HD12}. */
public final class NewestFirst {

    private NewestFirst() {
    }

    /** The numbers have no leading zeros, so the longer text is the later one: HD10 comes after HD9. */
    public static String by(String identifier) {
        return "length(" + identifier + ") desc, " + identifier + " desc";
    }
}
