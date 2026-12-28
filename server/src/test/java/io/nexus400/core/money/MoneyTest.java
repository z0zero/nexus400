package io.nexus400.core.money;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class MoneyTest {

    @ParameterizedTest
    @CsvSource({"500000, 500000.00", "500000.5, 500000.50", "0.00, 0.00", "1000.500, 1000.50", "10.005, 10.005"})
    void plainDecimalsKeepTheirValue(String text, String expected) {
        assertThat(Money.parsePlain(text).orElseThrow().toPlainString()).isEqualTo(expected);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", " ", "-1", "+1", "1e3", "1,000.00", "ten", ".5", "5.", " 5", "0x10"})
    void anythingElseIsNoAmount(String text) {
        assertThat(Money.parsePlain(text)).isEmpty();
    }

    @Test
    void textNeverHidesPrecision() {
        assertThat(Money.text(new BigDecimal("7"))).isEqualTo("7.00");
        assertThatThrownBy(() -> Money.text(new BigDecimal("7.001"))).isInstanceOf(ArithmeticException.class);
    }
}
