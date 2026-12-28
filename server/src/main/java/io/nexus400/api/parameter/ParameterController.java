package io.nexus400.api.parameter;

import io.nexus400.core.error.NxException;
import io.nexus400.query.parameter.ParameterInForce;
import io.nexus400.query.parameter.ParameterQueries;
import java.util.List;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@RestController
class ParameterController {

    /** The only set that administrators change while the bank runs. */
    private static final String PARAMETERS = "parameters";

    record ParametersInForce(String set, List<ParameterInForce> parameters) {
    }

    private final ParameterQueries parameters;
    private final CatalogueSets catalogue;

    ParameterController(ParameterQueries parameters, CatalogueSets catalogue) {
        this.parameters = parameters;
        this.catalogue = catalogue;
    }

    @GetMapping("/api/v1/params/{set}")
    @PreAuthorize("hasAuthority('params:read')")
    Object parameterSet(@PathVariable String set) {
        if (PARAMETERS.equals(set)) {
            return new ParametersInForce(set, parameters.inForce());
        }
        return catalogue.find(set).orElseThrow(() -> NxException.invalid("set", "There is no such set of reference data."));
    }
}
