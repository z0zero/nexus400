package io.nexus400.query.approval;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import java.util.List;
import tools.jackson.databind.JsonNode;

/**
 * An approval request with what is to be done and who may decide.
 *
 * @param payload the stored command
 * @param approverRoles in the order of the catalogue
 */
public record ApprovalDetail(@JsonUnwrapped Approval approval, JsonNode payload, List<String> approverRoles) {
}
