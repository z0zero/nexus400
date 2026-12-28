package io.nexus400.core.money;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Optional;
import java.util.regex.Pattern;

/** Conventions for money held in {@link BigDecimal}: storage scale two, exact text on the wire. */
public final class Money {

    public static final int STORAGE_SCALE = 2;
    public static final BigDecimal ZERO = BigDecimal.ZERO.setScale(STORAGE_SCALE);

    private static final Pattern PLAIN_DECIMAL = Pattern.compile("[0-9]+(\\.[0-9]+)?");

    /** Far longer than any amount. It only keeps a hostile text from costing time. */
    private static final int MAX_LENGTH = 140;

    private Money() {
    }

    /** Parses a plain decimal string. Signs, exponents, separators and blanks are not plain decimals. */
    public static Optional<BigDecimal> parsePlain(String text) {
        if (text == null || text.length() > MAX_LENGTH || !PLAIN_DECIMAL.matcher(text).matches()) {
            return Optional.empty();
        }
        return Optional.of(normalise(new BigDecimal(text)));
    }

    /** Uses the storage scale when that loses nothing; otherwise keeps the surplus digits for the scale check. */
    public static BigDecimal normalise(BigDecimal amount) {
        BigDecimal stripped = amount.stripTrailingZeros();
        return stripped.scale() <= STORAGE_SCALE ? stripped.setScale(STORAGE_SCALE) : stripped;
    }

    public static boolean fitsPostingScale(BigDecimal amount, Currency currency) {
        return amount.stripTrailingZeros().scale() <= currency.postingScale();
    }

    /** Exact two-decimal text. Fails when the value carries hidden precision, because that is a defect. */
    public static String text(BigDecimal amount) {
        return amount.setScale(STORAGE_SCALE, RoundingMode.UNNECESSARY).toPlainString();
    }

    public static boolean isPositive(BigDecimal amount) {
        return amount.signum() > 0;
    }
}
