package io.nexus400.core.catalog;

import io.nexus400.core.error.ErrorDefinition;
import io.nexus400.core.money.Currency;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** The JSON documents of the catalogue, one record per file. */
record CatalogDocuments(
        BranchFile branches,
        CurrencyFile currencies,
        GlFile glAccounts,
        ProductFile products,
        LimitFile limits,
        RoleFile roles,
        OperationFile operations,
        ErrorFile errors,
        TxnCodeFile txnCodes,
        HolidayCalendar calendar,
        ParameterFile parameters) {

    record BranchFile(String timeZone, List<Branch> branches) {
    }

    record CurrencyFile(BigDecimal maxCommandAmount, List<Currency> currencies) {
    }

    record GlFile(List<GlAccount> accounts) {
    }

    record ProductFile(List<Product> products) {
    }

    record LimitFile(Map<String, Map<String, BigDecimal>> roleAuthority, Map<String, BigDecimal> tillDifferenceAuthority,
            List<ChannelLimit> channelLimits, List<Rail> rails, List<Fee> fees) {
    }

    record Fee(String code, String currency, BigDecimal amount) {
    }

    record RoleFile(List<Role> roles) {
    }

    record OperationFile(List<OperationDefinition> operations, Map<String, Set<String>> approverRoles) {
    }

    record ErrorFile(List<ErrorDefinition> errors) {
    }

    record TxnCodeFile(List<TxnCode> txnCodes) {
    }

    record ParameterFile(List<ParameterDefinition> parameters) {
    }
}
