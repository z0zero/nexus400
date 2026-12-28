package io.nexus400.api.sandbox;

import io.nexus400.core.command.UserContext;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.parity.NormalisedState;
import io.nexus400.parity.StateReader;
import io.nexus400.sandbox.FaultPoint;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.sandbox.SeedOverrides;
import io.nexus400.sandbox.SeedPosition;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Controls for demonstrations and tests. Every path is unknown while the sandbox is off. */
@RestController
@RequestMapping("/api/v1/sandbox")
class SandboxController {

    record ResetRequest(@NotNull @Pattern(regexp = "core") String seed, Overrides seedOverrides) {

        SeedOverrides overrides() {
            return seedOverrides == null ? SeedOverrides.NONE : seedOverrides.values();
        }
    }

    /** Both parts are optional. */
    record Overrides(LocalDate businessDate, Boolean closeSeedTill) {

        SeedOverrides values() {
            return new SeedOverrides(businessDate, Boolean.TRUE.equals(closeSeedTill));
        }
    }

    record Reset(String seed, LocalDate businessDate, String dayState, String lastReference) {
        static Reset of(SeedPosition position) {
            return new Reset(position.seed(), position.businessDate(), position.dayState(), position.lastReference());
        }
    }

    record Fault(@NotNull FaultPoint point, @NotNull @Min(0) @Max(1000) Integer remaining) {
    }

    record Faults(List<Fault> faults) {
        static Faults of(Map<FaultPoint, Integer> armed) {
            return new Faults(armed.entrySet().stream().sorted(Map.Entry.comparingByKey())
                    .map(entry -> new Fault(entry.getKey(), entry.getValue())).toList());
        }
    }

    private static final Logger LOG = LoggerFactory.getLogger(SandboxController.class);

    private final ObjectProvider<SandboxControl> sandbox;
    private final StateReader states;

    SandboxController(ObjectProvider<SandboxControl> sandbox, StateReader states) {
        this.sandbox = sandbox;
        this.states = states;
    }

    /** Runs before a body is read, so the answer does not depend on it. */
    @ModelAttribute
    void requireSandbox() {
        available();
    }

    @PostMapping("/reset")
    @PreAuthorize("hasAuthority('sandbox:control')")
    Reset reset(@Valid @RequestBody ResetRequest request, @AuthenticationPrincipal UserContext user) {
        LOG.info("{} reset the sandbox", user.userId());
        return Reset.of(available().reset(request.overrides()));
    }

    @GetMapping("/state")
    @PreAuthorize("hasAuthority('sandbox:control')")
    NormalisedState state(@RequestParam(defaultValue = "ad-hoc") @Size(max = 80) String scenario) {
        return states.read(scenario, available().position().lastJournalNo());
    }

    @PostMapping("/faults")
    @PreAuthorize("hasAuthority('sandbox:control')")
    Faults arm(@Valid @RequestBody Fault fault, @AuthenticationPrincipal UserContext user) {
        LOG.info("{} set the fault point {} to {}", user.userId(), fault.point(), fault.remaining());
        SandboxControl control = available();
        control.arm(fault.point(), fault.remaining());
        return Faults.of(control.faults());
    }

    private SandboxControl available() {
        SandboxControl control = sandbox.getIfAvailable();
        if (control == null) {
            throw new NxException(ErrorCode.NOT_FOUND);
        }
        return control;
    }
}
