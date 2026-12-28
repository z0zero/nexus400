package io.nexus400.rules;

import static org.assertj.core.api.Assertions.assertThat;

import net.jqwik.api.Example;
import net.jqwik.api.ForAll;
import net.jqwik.api.Property;
import net.jqwik.api.constraints.StringLength;

class NarrativeTest {

    /** One character of the contract, two of Java. */
    private static final String WIDE = "\uD83D\uDCB3";

    @Example
    void partsAreJoinedInTheirOrder() {
        assertThat(Narrative.of("PWR01", "INV-2026-0001")).isEqualTo("PWR01, INV-2026-0001");
    }

    @Example
    void theLongestTextStaysWhole() {
        assertThat(Narrative.of("PWR01", "N".repeat(133))).isEqualTo("PWR01, " + "N".repeat(133));
        assertThat(Narrative.of("PWR01", "N".repeat(134))).isEqualTo("PWR01, " + "N".repeat(133));
    }

    @Example
    void aCharacterOutsideTheBasicPlaneCountsOnceAndIsNeverSplit() {
        assertThat(Narrative.of("PWR01", WIDE.repeat(133))).isEqualTo("PWR01, " + WIDE.repeat(133));
        assertThat(Narrative.of("PWR01", WIDE.repeat(140))).isEqualTo("PWR01, " + WIDE.repeat(133));
    }

    @Property
    void theTextFitsTheJournalAndKeepsItsBeginning(@ForAll @StringLength(max = 200) String first,
            @ForAll @StringLength(max = 200) String second) {
        String narrative = Narrative.of(first, second);
        assertThat(narrative.codePointCount(0, narrative.length())).isLessThanOrEqualTo(Narrative.MAX_CODE_POINTS);
        assertThat(first + ", " + second).startsWith(narrative);
    }
}
