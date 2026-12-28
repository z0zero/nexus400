package io.nexus400.core.time;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;
import java.time.format.ResolverStyle;
import java.time.temporal.ChronoField;
import java.util.Locale;

/**
 * The one form of a date on the wire, yyyy-MM-dd from year 1 to year 9999. The ISO formatter of the JDK also reads signed years of
 * up to nine digits, which no database column holds.
 */
public final class IsoDate {

    public static final DateTimeFormatter FORMAT = new DateTimeFormatterBuilder()
            .appendValue(ChronoField.YEAR_OF_ERA, 4).appendLiteral('-')
            .appendValue(ChronoField.MONTH_OF_YEAR, 2).appendLiteral('-')
            .appendValue(ChronoField.DAY_OF_MONTH, 2)
            .parseDefaulting(ChronoField.ERA, 1)
            .toFormatter(Locale.ROOT)
            .withResolverStyle(ResolverStyle.STRICT);

    private IsoDate() {
    }

    /** @throws java.time.format.DateTimeParseException when the text has another form or names no day */
    public static LocalDate parse(String text) {
        return LocalDate.parse(text, FORMAT);
    }
}
