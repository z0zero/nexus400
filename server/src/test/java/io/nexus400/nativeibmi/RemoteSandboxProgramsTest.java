package io.nexus400.nativeibmi;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

/** JTOpen without an IBM i. The calls themselves were never answered by one: NATIVE VERIFICATION PENDING. */
class RemoteSandboxProgramsTest {

    private final RemoteSandboxPrograms programs = new RemoteSandboxPrograms(new Binder(new MapConfigurationPropertySource(Map.of(
            "nexus.native.host", "127.0.0.1",
            "nexus.native.connect-timeout", "2s",
            "nexus.native.reset.enabled", "true",
            "nexus.native.reset.user", "NXRST",
            "nexus.native.reset.password", "not-a-real-password",
            "nexus.native.reset.source-root", "/nexus400/native/ibmi"))).bind("nexus.native", NativeProperties.class).get());

    @Test
    void nobodyAnswersAndTheReasonIsNamed() {
        assertThatThrownBy(programs::reset).isInstanceOfSatisfying(NxException.class, failure -> {
            assertThat(failure.code()).isEqualTo(ErrorCode.NATIVE_UNAVAILABLE);
            assertThat(failure.detail()).isEqualTo("NXRESET cannot be used. The IBM i refused or dropped the connection.");
        });
        assertThatThrownBy(programs::fault).hasMessageContaining("NXFAULT cannot be used.");
        assertThatThrownBy(() -> programs.setFault("AFTER_DEBIT")).hasMessageContaining("NXFAULT cannot be used.");
    }

    /** As the README of the native engine writes it. */
    @Test
    void theWholeDataAreaIsReplaced() {
        assertThat(RemoteSandboxPrograms.faultCommand("NEXUS400", "AFTER_DEBIT"))
                .isEqualTo("CHGDTAARA DTAARA(NEXUS400/NXFAULT *ALL) VALUE('AFTER_DEBIT')");
    }
}
