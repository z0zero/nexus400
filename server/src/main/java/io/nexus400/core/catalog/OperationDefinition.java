package io.nexus400.core.catalog;

import java.util.List;
import java.util.Map;

/** Contract metadata of one operation. The payload maps each field name to its type expression. */
public record OperationDefinition(
        String code,
        String path,
        String permission,
        boolean financial,
        ApprovalPolicy approval,
        List<String> txnCodes,
        Map<String, String> payload) {

    public enum ApprovalPolicy { NEVER, OVER_AUTHORITY, ALWAYS }
}
