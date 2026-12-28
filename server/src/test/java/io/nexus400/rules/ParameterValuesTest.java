package io.nexus400.rules;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import io.nexus400.core.catalog.ParameterDefinition;
import io.nexus400.core.catalog.ParameterDefinition.Type;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Currency;
import java.math.BigDecimal;
import net.jqwik.api.ForAll;
import net.jqwik.api.Property;
import net.jqwik.api.constraints.IntRange;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class ParameterValuesTest {

    private static final Currency RUPIAH = new Currency("IDR", "Rupiah", 0, "Rp", true);
    private static final BigDecimal MAX_AMOUNT = new BigDecimal("999999999999.99");

    private static void require(Type type, String value) {
        ParameterValues.require(new ParameterDefinition("some.key", "1", type, 1, 9999, "Some parameter"), value, RUPIAH, MAX_AMOUNT);
    }

    @ParameterizedTest
    @CsvSource({"RATE, 0", "RATE, 100", "RATE, 100.000000", "RATE, 0.000001", "RATE, 007.5",
        "INTEGER, 1", "INTEGER, 9999", "INTEGER, 000000012",
        "MONEY_IDR, 0", "MONEY_IDR, 999999999999", "MONEY_IDR, 7500000.00", "MONEY_IDR, 5.000"})
    void valuesInsideTypeAndRangeAreAccepted(Type type, String value) {
        assertThatCode(() -> require(type, value)).doesNotThrowAnyException();
    }

    @ParameterizedTest
    @CsvSource({"RATE, 100.000001", "RATE, 20.0000000", "RATE, 100.5", "RATE, ten", "RATE, -1", "RATE, 1e1", "RATE, .5", "RATE, 5.",
        "INTEGER, 0", "INTEGER, 10000", "INTEGER, 3.0", "INTEGER, 1234567890", "INTEGER, 0000000012", "INTEGER, +5",
        "MONEY_IDR, 1000000000000", "MONEY_IDR, 999999999999.99", "MONEY_IDR, 1000.50", "MONEY_IDR, -5", "MONEY_IDR, '1,000'"})
    void everythingElseIsRefusedOnTheValue(Type type, String value) {
        NxException refusal = catchThrowableOfType(NxException.class, () -> require(type, value));
        assertThat(refusal.code()).isEqualTo(ErrorCode.VALIDATION_FAILED);
        assertThat(refusal.field()).isEqualTo("value");
    }

    /** Characters that Java counts as digits but the contract does not. */
    @ParameterizedTest
    @ValueSource(strings = {"\u0661\u0662", "\uFF11", "\u0967"})
    void onlyLatinDigitsAreDigits(String value) {
        for (Type type : Type.values()) {
            assertThat(catchThrowableOfType(NxException.class, () -> require(type, value))).as("%s", type).isNotNull();
        }
    }

    @Property
    void integersAreAcceptedExactlyInsideTheRange(@ForAll @IntRange(min = 0, max = 20_000) int number) {
        NxException refusal = catchThrowableOfType(NxException.class, () -> require(Type.INTEGER, String.valueOf(number)));
        assertThat(refusal == null).isEqualTo(number >= 1 && number <= 9999);
    }

    /** Millionths of a percent, so the boundary at 100 is met from both sides. */
    @Property
    void ratesAreAcceptedUpToOneHundred(@ForAll @IntRange(min = 99_999_000, max = 100_001_000) int millionths) {
        String rate = BigDecimal.valueOf(millionths, 6).toPlainString();
        NxException refusal = catchThrowableOfType(NxException.class, () -> require(Type.RATE, rate));
        assertThat(refusal == null).isEqualTo(millionths <= 100_000_000);
    }
}
