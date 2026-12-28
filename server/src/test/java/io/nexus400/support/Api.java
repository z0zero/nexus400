package io.nexus400.support;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.UnaryOperator;
import org.springframework.boot.test.context.TestComponent;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Calls the REST interface as a signed-in member of staff and holds every answer against the OpenAPI contract. */
@TestComponent
public class Api {

    /** The documented default of the local sandbox. */
    public static final String PASSWORD = "nexus400-sandbox";

    public record Answer(int status, JsonNode body, MockHttpServletResponse response) {

        public Answer expect(int expected) {
            assertThat(status).as("%s", body).isEqualTo(expected);
            return this;
        }

        public String text(String pointer) {
            return body.at(pointer).asString();
        }

        public Answer expectError(int expected, String symbol) {
            expect(expected);
            assertThat(text("/error/symbol")).as("%s", body).isEqualTo(symbol);
            assertThat(text("/error/detail")).as("no Java class names").doesNotContain("java.", "io.nexus400");
            return this;
        }
    }

    private final OpenApiContract contract = new OpenApiContract();
    private final Map<String, String> tokens = new ConcurrentHashMap<>();
    private final MockMvc mvc;
    private final JsonMapper mapper;

    Api(MockMvc mvc, JsonMapper mapper) {
        this.mvc = mvc;
        this.mapper = mapper;
    }

    public String token(String user) {
        return tokens.computeIfAbsent(user, id -> login(id, PASSWORD).expect(200).text("/token"));
    }

    public Answer login(String user, String password) {
        return call("POST", "/api/v1/auth/login", request -> request.contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsString(Map.of("userId", user, "password", password))));
    }

    /** @param path path as the contract writes it, with variables in braces */
    public Answer get(String user, String path, UnaryOperator<MockHttpServletRequestBuilder> request, Object... variables) {
        return call("GET", path, builder -> request.apply(authorised(builder, user)), variables);
    }

    public Answer get(String user, String path, Object... variables) {
        return get(user, path, UnaryOperator.identity(), variables);
    }

    public Answer command(String user, String path, String requestKey, Object payload) {
        return command(user, path, builder -> builder.header("Idempotency-Key", requestKey)
                .content(payload instanceof String text ? text : mapper.writeValueAsString(payload)));
    }

    public Answer command(String user, String path, UnaryOperator<MockHttpServletRequestBuilder> request) {
        return post(user, "/api/v1/commands/" + path, request);
    }

    public Answer post(String user, String path, UnaryOperator<MockHttpServletRequestBuilder> request) {
        return call("POST", path, builder -> request.apply(authorised(builder, user).contentType(MediaType.APPLICATION_JSON)));
    }

    private MockHttpServletRequestBuilder authorised(MockHttpServletRequestBuilder builder, String user) {
        return builder.header(HttpHeaders.AUTHORIZATION, "Bearer " + token(user));
    }

    public Answer call(String method, String path, UnaryOperator<MockHttpServletRequestBuilder> request, Object... variables) {
        try {
            MockHttpServletResponse response = mvc.perform(request.apply(
                    MockMvcRequestBuilders.request(HttpMethod.valueOf(method), path, variables)))
                    .andReturn().getResponse();
            String body = response.getContentAsString(StandardCharsets.UTF_8);
            contract.assertConforms(method, path, response.getStatus(), body);
            return new Answer(response.getStatus(), mapper.readTree(body), response);
        } catch (Exception problem) {
            throw new AssertionError(method + " " + path + " could not be performed", problem);
        }
    }
}
