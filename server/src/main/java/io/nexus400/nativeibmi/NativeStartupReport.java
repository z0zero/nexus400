package io.nexus400.nativeibmi;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

/** Says at startup whether the IBM i answers. The server runs in both cases, because only a running server can report its state. */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
class NativeStartupReport implements ApplicationRunner {

    private static final Logger LOG = LoggerFactory.getLogger(NativeStartupReport.class);

    private final NativeService service;
    private final NativeProperties properties;

    NativeStartupReport(NativeService service, NativeProperties properties) {
        this.service = service;
        this.properties = properties;
    }

    @Override
    public void run(ApplicationArguments arguments) {
        if (!properties.secure()) {
            LOG.warn("nexus.native.secure is off: data travels to the IBM i without encryption");
        } else if (properties.missing().isEmpty() && System.getProperty("javax.net.ssl.trustStore") == null) {
            LOG.warn("The certificate of the IBM i is checked against every public authority, and JTOpen does not compare the host"
                    + " name. Set javax.net.ssl.trustStore to a file that holds only the authority of the IBM i.");
        }
        ServiceState state = service.state();
        if (state.usable()) {
            LOG.info("Native mode: build {} on release {}, business day {} {}", state.buildId(), state.osRelease(), state.businessDate(),
                    state.dayState());
        } else {
            LOG.error("Native mode without a usable IBM i. Commands and queries answer NATIVE_UNAVAILABLE. {}", state.problem());
        }
    }
}
