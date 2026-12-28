package io.nexus400.query.gl;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.nexus400.core.catalog.GlAccount;
import io.nexus400.core.catalog.GlAccount.GlClass;

/** @param normalBalance the side that increases accounts of this class */
public record GlAccountSummary(String code, String name, @JsonProperty("class") GlClass glClass, String normalBalance,
        boolean centralised, boolean manual, boolean control) {

    static GlAccountSummary of(GlAccount account) {
        boolean debit = account.glClass() == GlClass.ASSET || account.glClass() == GlClass.EXPENSE;
        return new GlAccountSummary(account.code(), account.name(), account.glClass(), debit ? "D" : "C", account.centralised(),
                account.manual(), account.control());
    }
}
