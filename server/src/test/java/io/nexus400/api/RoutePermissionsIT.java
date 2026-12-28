package io.nexus400.api;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.support.OpenApiContract;
import io.nexus400.support.SandboxTest;
import java.util.Map;
import java.util.TreeMap;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

/** Every route of the server exists in the contract and asks for the permission named there. */
@SandboxTest
class RoutePermissionsIT {

    @Autowired
    @Qualifier("requestMappingHandlerMapping")
    private RequestMappingHandlerMapping mapping;

    @Test
    void routesAskForTheContractedPermission() {
        OpenApiContract contract = new OpenApiContract();
        Map<String, String> contracted = contract.permissions();
        contract.permissionsForOwnRecords().forEach((route, own) -> contracted.merge(route, own, (all, mine) -> all + ", " + mine));
        Map<String, String> actual = new TreeMap<>();
        mapping.getHandlerMethods().forEach((route, method) -> route.getPatternValues().stream()
                .filter(path -> path.startsWith("/api/") && !path.startsWith("/api/v1/commands/"))
                .forEach(path -> actual.put(route.getMethodsCondition().getMethods().iterator().next() + " " + path,
                        permission(method.getMethodAnnotation(PreAuthorize.class)))));

        assertThat(actual).isNotEmpty();
        assertThat(contracted).containsAllEntriesOf(actual);
    }

    private static String permission(PreAuthorize rule) {
        if (rule == null) {
            return "public";
        }
        return rule.value().equals("isAuthenticated()") ? "authenticated"
                : rule.value().replaceAll("^has(Any)?Authority\\('(.+)'\\)$", "$2").replace("', '", ", ");
    }
}
