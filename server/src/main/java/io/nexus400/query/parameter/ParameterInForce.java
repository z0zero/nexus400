package io.nexus400.query.parameter;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.time.LocalDateTime;

/** A row of V_PARAMETER. Only integers have a range, and only changed parameters name who changed them. */
public record ParameterInForce(
        @JsonProperty("key") String parameterKey,
        @JsonProperty("value") String parameterValue,
        @JsonProperty("type") String parameterType,
        @JsonProperty("min") Integer minValue,
        @JsonProperty("max") Integer maxValue,
        String description,
        String updatedBy,
        LocalDateTime updatedAt) {

    static final String COLUMNS =
            "parameter_key, parameter_value, parameter_type, min_value, max_value, description, updated_by, updated_at";
}
