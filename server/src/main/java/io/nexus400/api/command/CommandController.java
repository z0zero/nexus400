package io.nexus400.api.command;

import io.nexus400.api.error.ApiException;
import io.nexus400.api.error.ErrorResponses;
import io.nexus400.api.error.HttpError;
import io.nexus400.api.web.Correlation;
import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.OperationDefinition;
import io.nexus400.core.command.Channel;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.command.UserContext;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.Locale;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * One entry for all operations of the catalogue.
 *
 * <p>Whatever is wrong with key, channel or body reaches the engine as null, because the contract fixes the order in which
 * problems are reported and permission comes first.
 */
@RestController
class CommandController {

    /** Room for a payroll of 500 lines. */
    private static final int MAX_BODY_BYTES = 256 * 1024;

    private final JsonMapper mapper = JsonMapper.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();
    private final CommandService commands;
    private final ErrorResponses errors;
    private final Catalog catalog;
    private final Map<String, OperationDefinition> operationsByPath;

    CommandController(CommandService commands, ErrorResponses errors, Catalog catalog) {
        this.commands = commands;
        this.errors = errors;
        this.catalog = catalog;
        this.operationsByPath = catalog.operations().stream()
                .collect(Collectors.toUnmodifiableMap(OperationDefinition::path, Function.identity()));
    }

    @PostMapping("/api/v1/commands/{path}")
    @PreAuthorize("isAuthenticated()")
    ResponseEntity<CommandEnvelope> execute(@PathVariable String path,
            @RequestHeader(name = "Idempotency-Key", required = false) String requestKey,
            @RequestHeader(name = "X-Nexus-Channel", defaultValue = "TELLER") String channel,
            @AuthenticationPrincipal UserContext user, HttpServletRequest http, Locale locale) throws IOException {
        OperationDefinition definition = operationsByPath.get(path);
        if (definition == null) {
            throw new ApiException(HttpError.NOT_FOUND);
        }
        CommandResult result = commands.execute(new CommandRequest(Operation.valueOf(definition.code()),
                Channel.find(channel).orElse(null), user, requestKey, payload(http), Correlation.id()));
        return ResponseEntity.status(status(result)).body(CommandEnvelope.of(result, errors.describe(result.error(), locale)));
    }

    private JsonNode payload(HttpServletRequest http) throws IOException {
        byte[] body = http.getInputStream().readNBytes(MAX_BODY_BYTES + 1);
        if (body.length > MAX_BODY_BYTES) {
            return null;
        }
        try {
            return mapper.readTree(body);
        } catch (JacksonException malformed) {
            return null;
        }
    }

    private int status(CommandResult result) {
        if (result.error() != null) {
            return catalog.error(result.error().code()).http();
        }
        return (result.status() == CommandStatus.PENDING_APPROVAL ? HttpStatus.ACCEPTED : HttpStatus.OK).value();
    }
}
