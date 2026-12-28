package io.nexus400.core.catalog;

import io.nexus400.core.contract.ContractFiles;

/** Reads the catalogue that the build packages from the contracts directory. */
public final class CatalogLoader {

    private CatalogLoader() {
    }

    public static Catalog load() {
        return new Catalog(new CatalogDocuments(
                read("branches", CatalogDocuments.BranchFile.class),
                read("currencies", CatalogDocuments.CurrencyFile.class),
                read("gl-accounts", CatalogDocuments.GlFile.class),
                read("products", CatalogDocuments.ProductFile.class),
                read("limits", CatalogDocuments.LimitFile.class),
                read("roles", CatalogDocuments.RoleFile.class),
                read("operations", CatalogDocuments.OperationFile.class),
                read("errors", CatalogDocuments.ErrorFile.class),
                read("txn-codes", CatalogDocuments.TxnCodeFile.class),
                read("calendar", HolidayCalendar.class),
                read("parameters", CatalogDocuments.ParameterFile.class)));
    }

    private static <T> T read(String name, Class<T> type) {
        return ContractFiles.read("catalog/" + name + ".json", type);
    }
}
