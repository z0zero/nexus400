package io.nexus400.api.request;

import io.nexus400.core.command.UserContext;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.query.request.RequestQueries;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** Lets a client that lost a response learn the outcome without submitting the command again. */
@RestController
class RequestController {

    private final RequestQueries requests;
    private final JsonMapper mapper;

    RequestController(RequestQueries requests, JsonMapper mapper) {
        this.requests = requests;
        this.mapper = mapper;
    }

    /** A key of another user is reported as not found, so nobody can probe which keys exist. */
    @GetMapping("/api/v1/requests/{requestKey}")
    @PreAuthorize("isAuthenticated()")
    ObjectNode result(@PathVariable String requestKey, @AuthenticationPrincipal UserContext user) {
        return requests.findResult(requestKey, user.userId())
                .map(stored -> mapper.readValue(stored, ObjectNode.class).put("replayed", true))
                .orElseThrow(() -> new NxException(ErrorCode.NOT_FOUND));
    }
}
