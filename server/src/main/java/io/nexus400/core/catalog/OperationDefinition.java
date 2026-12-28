package io.nexus400.core.catalog;

import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Contract metadata of one operation.
 *
 * @param serviceChannels channels on which the service identity may use the operation; empty for staff only
 * @param payload type expression by field name
 */
public record OperationDefinition(
        String code,
        String path,
        String permission,
        boolean financial,
        ApprovalPolicy approval,
        Set<String> serviceChannels,
        List<String> txnCodes,
        Map<String, String> payload) {

    public enum ApprovalPolicy { NEVER, OVER_AUTHORITY, TILL_DIFFERENCE, ALWAYS }

    public OperationDefinition {
        serviceChannels = serviceChannels == null ? Set.of() : serviceChannels;
    }
}
