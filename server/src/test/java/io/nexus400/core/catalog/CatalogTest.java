package io.nexus400.core.catalog;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import java.util.Arrays;
import org.junit.jupiter.api.Test;

class CatalogTest {

    private final Catalog catalog = CatalogLoader.load();

    @Test
    void operationsOfCodeAndContractAreTheSame() {
        assertThat(Arrays.stream(Operation.values()).map(Enum::name))
                .containsExactlyInAnyOrderElementsOf(catalog.operations().stream().map(OperationDefinition::code).toList());
    }

    @Test
    void everyErrorHasTextInBothLanguages() {
        assertThat(ErrorCode.values()).allSatisfy(code -> {
            assertThat(catalog.error(code).en()).isNotBlank();
            assertThat(catalog.error(code).id()).isNotBlank();
        });
    }

    @Test
    void aRoleWithoutEntryHasNoAuthority() {
        assertThat(catalog.authority(catalog.role("TELLER"), "IDR")).isEqualByComparingTo("50000000");
        assertThat(catalog.authority(catalog.role("AUDITOR"), "IDR")).isZero();
        assertThat(catalog.authority(catalog.role("TELLER"), "XXX")).isZero();
    }

    @Test
    void anExactChannelRuleWinsOverTheWildcard() {
        assertThat(catalog.channelLimit("MOBILE", "TRANSFER_INTERNAL", "IDR")).get()
                .extracting(ChannelLimit::operation).isEqualTo(ChannelLimit.ANY_OPERATION);
        assertThat(catalog.channelLimit("ATM", "ATM_WITHDRAWAL", "IDR")).get()
                .extracting(ChannelLimit::operation).isEqualTo("ATM_WITHDRAWAL");
        assertThat(catalog.channelLimit("TELLER", "TRANSFER_INTERNAL", "IDR")).isEmpty();
    }
}
