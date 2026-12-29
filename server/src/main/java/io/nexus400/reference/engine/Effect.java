package io.nexus400.reference.engine;

import io.nexus400.core.command.CommandError;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Money;
import io.nexus400.reference.ledger.Posting;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Optional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * What a handler did: status, journal reference and the operation-specific result fields.
 *
 * @param businessDate the date the effect belongs to when that is not the date on which the command was accepted, otherwise null
 */
public record Effect(CommandStatus status, String reference, String approvalId, LocalDate businessDate, ObjectNode result,
        CommandError error, FollowUp followUp) {

    private static Effect of(CommandStatus status, String reference, String approvalId, CommandError error) {
        return new Effect(status, reference, approvalId, null, JsonNodeFactory.instance.objectNode(), error, null);
    }

    public static Effect completed() {
        return of(CommandStatus.COMPLETED, null, null, null);
    }

    public static Effect posted(Posting posting) {
        Effect effect = of(CommandStatus.POSTED, posting.reference(), null, null);
        if (posting.riskFlags().isEmpty()) {
            return effect;
        }
        ArrayNode flags = JsonNodeFactory.instance.arrayNode();
        posting.riskFlags().forEach(flags::add);
        return effect.with("riskFlags", flags);
    }

    /** A journal without lines is not created, and the command then completes without a reference. */
    public static Effect postedOrCompleted(Optional<Posting> posting) {
        return posting.map(Effect::posted).orElseGet(Effect::completed);
    }

    /** For commands that commit part of their work although they fail, such as a batch that stops at a step. */
    public static Effect failed(NxException failure) {
        return of(CommandStatus.FAILED, null, null, CommandError.of(failure));
    }

    static Effect pendingApproval(String approvalId) {
        return of(CommandStatus.PENDING_APPROVAL, null, approvalId, null);
    }

    public Effect with(String name, String value) {
        return with(name, JsonNodeFactory.instance.stringNode(value));
    }

    public Effect with(String name, BigDecimal money) {
        return with(name, Money.text(money));
    }

    public Effect with(String name, JsonNode value) {
        ObjectNode extended = result.deepCopy();
        extended.set(name, value);
        return new Effect(status, reference, approvalId, businessDate, extended, error, followUp);
    }

    public Effect decided(String decidedApprovalId, String approvalStatus) {
        return new Effect(status, reference, decidedApprovalId, businessDate, result, error, followUp).with("approvalStatus", approvalStatus);
    }

    public Effect on(LocalDate date) {
        return new Effect(status, reference, approvalId, date, result, error, followUp);
    }

    public Effect then(FollowUp next) {
        return new Effect(status, reference, approvalId, businessDate, result, error, next);
    }
}
