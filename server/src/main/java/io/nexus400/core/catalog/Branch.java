package io.nexus400.core.catalog;

public record Branch(String code, String name, String city, String kind) {

    /** Head office carries every centralised GL position. */
    public static final String HEAD_OFFICE = "000";
}
