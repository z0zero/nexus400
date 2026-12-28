package io.nexus400.core.catalog;

import com.fasterxml.jackson.annotation.JsonProperty;

public record GlAccount(String code, String name, @JsonProperty("class") GlClass glClass, boolean centralised, boolean manual,
        boolean control) {

    public enum GlClass { ASSET, LIABILITY, EQUITY, INCOME, EXPENSE }
}
