package io.nexus400.support;

import static org.assertj.core.api.Assertions.assertThat;

import com.networknt.schema.InputFormat;
import com.networknt.schema.SchemaRegistry;
import com.networknt.schema.SpecificationVersion;
import java.io.IOException;
import java.io.Reader;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import org.yaml.snakeyaml.Yaml;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** The published REST contract as a judge for real responses. */
public final class OpenApiContract {

    private static final Path FILE = Path.of("..", "contracts", "openapi", "nexus400.yaml");

    private final JsonMapper mapper = new JsonMapper();
    private final SchemaRegistry schemas = SchemaRegistry.withDefaultDialect(SpecificationVersion.DRAFT_2020_12);
    private final JsonNode document;

    public OpenApiContract() {
        try (Reader reader = Files.newBufferedReader(FILE)) {
            Map<String, Object> yaml = new Yaml().load(reader);
            this.document = mapper.valueToTree(yaml);
        } catch (IOException problem) {
            throw new UncheckedIOException(problem);
        }
    }

    /**
     * Permission by "METHOD path", for every query and control endpoint. Commands are judged by the engine. Where several
     * permissions grant access they are separated by a comma, the main one first.
     */
    public Map<String, String> permissions() {
        Map<String, String> permissions = new TreeMap<>();
        document.required("paths").properties().forEach(path -> path.getValue().properties().stream()
                .filter(method -> method.getValue().has("x-permission") && !method.getValue().has("x-operation"))
                .forEach(method -> permissions.put(method.getKey().toUpperCase(Locale.ROOT) + " " + path.getKey(),
                        permission(method.getValue()))));
        return permissions;
    }

    private static String permission(JsonNode operation) {
        StringBuilder permission = new StringBuilder(operation.required("x-permission").stringValue());
        operation.path("x-permission-alternatives").forEach(alternative -> permission.append(", ").append(alternative.stringValue()));
        return permission.toString();
    }

    public void assertConforms(String method, String path, int status, String body) {
        JsonNode operation = document.required("paths").required(path).required(method.toLowerCase(Locale.ROOT));
        JsonNode response = operation.required("responses").path(String.valueOf(status));
        assertThat(response.isMissingNode()).as("%s %s may answer %s", method, path, status).isFalse();
        if (response.has("$ref")) {
            response = document.at(response.required("$ref").stringValue().substring(1));
        }
        ObjectNode schema = mapper.createObjectNode();
        schema.set("components", document.required("components"));
        schema.set("allOf", mapper.createArrayNode().add(response.at("/content/application~1json/schema")));
        assertThat(schemas.getSchema(schema.toString()).validate(body, InputFormat.JSON)).as("%s %s: %s", method, path, body).isEmpty();
    }

    /** By "METHOD path", the permission that opens an endpoint for the caller's own records only. Few endpoints have one. */
    public Map<String, String> permissionsForOwnRecords() {
        Map<String, String> permissions = new TreeMap<>();
        document.required("paths").properties().forEach(path -> path.getValue().properties().stream()
                .filter(method -> method.getValue().has("x-permission-own"))
                .forEach(method -> permissions.put(method.getKey().toUpperCase(Locale.ROOT) + " " + path.getKey(),
                        method.getValue().required("x-permission-own").stringValue())));
        return permissions;
    }
}
