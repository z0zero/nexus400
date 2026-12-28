package io.nexus400.query;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Channel;
import io.nexus400.core.error.NxException;
import java.util.Optional;
import java.util.function.Function;
import org.springframework.stereotype.Component;

/** Catalogue codes a caller asks for. An unknown one is a mistake and not an empty result. Every method accepts null. */
@Component
public class KnownCodes {

    private final Catalog catalog;

    KnownCodes(Catalog catalog) {
        this.catalog = catalog;
    }

    public void requireBranch(String code) {
        require(code, "branch", catalog::findBranch);
    }

    public void requireCurrency(String code) {
        require(code, "currency", catalog::findCurrency);
    }

    public void requireGl(String code) {
        require(code, "gl", catalog::findGlAccount);
    }

    public void requireChannel(String code) {
        require(code, "channel", Channel::find);
    }

    public void requireTxnCode(String code) {
        require(code, "txnCode", catalog::findTxnCode);
    }

    private static void require(String code, String field, Function<String, Optional<?>> lookup) {
        if (code != null && lookup.apply(code).isEmpty()) {
            throw NxException.invalid(field, "Unknown code.");
        }
    }
}
