package io.nexus400.api.system;

import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.EngineInfo;
import io.nexus400.core.platform.Platform;
import io.nexus400.core.platform.Release;
import io.nexus400.query.system.BusinessDayQueries;
import io.nexus400.query.system.BusinessDayStatus;
import io.nexus400.sandbox.SandboxControl;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/system")
class SystemController {

    private final BankingEngine engine;
    private final Platform platform;
    private final Release release;
    private final BusinessDayQueries days;
    private final boolean sandbox;

    SystemController(BankingEngine engine, Platform platform, Release release, BusinessDayQueries days,
            ObjectProvider<SandboxControl> sandbox) {
        this.engine = engine;
        this.platform = platform;
        this.release = release;
        this.days = days;
        this.sandbox = sandbox.getIfAvailable() != null;
    }

    /** Uses only what the engine already knows about itself, so it also answers while the database or the IBM i is away. */
    @GetMapping("/info")
    @PreAuthorize("isAuthenticated()")
    SystemInfo info() {
        EngineInfo active = engine.info();
        return new SystemInfo(active.mode(), new SystemInfo.Engine(active.name(), active.version()), platform.database(),
                platform.nativeStatus(), sandbox, release);
    }

    @GetMapping("/business-day")
    @PreAuthorize("isAuthenticated()")
    BusinessDayStatus businessDay() {
        return days.current();
    }
}
