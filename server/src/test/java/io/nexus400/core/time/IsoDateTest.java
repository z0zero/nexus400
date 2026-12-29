package io.nexus400.core.time;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;

import java.time.format.DateTimeParseException;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class IsoDateTest {

    @ParameterizedTest
    @ValueSource(strings = {"0001-01-01", "2026-01-30", "2028-02-29", "9999-12-31"})
    void readsAndWritesTheSameText(String text) {
        assertThat(IsoDate.parse(text)).hasToString(text);
        assertThat(IsoDate.FORMAT.format(IsoDate.parse(text))).isEqualTo(text);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "0000-01-01", "-0001-01-01", "+2026-01-30", "+12026-01-30", "12026-01-30", "2026-02-29", "2026-1-30",
        "20260130", "2026-01-30T00:00", " 2026-01-30", "2026-01-30 ", "\u0662\u0660\u0662\u0666-01-30"})
    void refusesEveryOtherForm(String text) {
        assertThatExceptionOfType(DateTimeParseException.class).isThrownBy(() -> IsoDate.parse(text));
    }
}
