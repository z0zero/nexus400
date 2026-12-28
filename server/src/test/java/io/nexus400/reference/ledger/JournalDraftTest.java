package io.nexus400.reference.ledger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.CatalogLoader;
import io.nexus400.core.catalog.ProductKind;
import io.nexus400.core.error.NxException;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;

class JournalDraftTest {

    private static final Catalog CATALOG = CatalogLoader.load();
    private static final BigDecimal AMOUNT = new BigDecimal("500000.00");

    static Account savings(String accountNo, String currency) {
        return new Account(accountNo, "0010000001", accountNo.substring(0, 3), "SAV-REG", ProductKind.SAVINGS, "2010", currency,
                AccountStatus.ACTIVE, Restriction.NONE, new BigDecimal("1000000.00"), BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO,
                BigDecimal.ZERO, LocalDate.of(2024, 3, 1), null, null);
    }

    private static JournalDraft draft(String code) {
        return new JournalDraft(CATALOG, code);
    }

    private static List<String> text(List<JournalLine> lines) {
        return lines.stream().map(line -> line.branch() + " " + line.gl() + " " + line.side() + " " + line.amount()).toList();
    }

    @Test
    void aTransferInsideOneBranchNeedsNoInterBranchLines() {
        List<JournalLine> lines = draft("TRF").debit(savings("001400000001", "IDR"), AMOUNT)
                .credit(savings("001400000002", "IDR"), AMOUNT).complete();
        assertThat(text(lines)).containsExactly("001 2010 D 500000.00", "001 2010 C 500000.00");
    }

    @Test
    void aTransferBetweenBranchesBalancesEachBranch() {
        List<JournalLine> lines = draft("TRF").debit(savings("001400000001", "IDR"), AMOUNT)
                .credit(savings("002400000001", "IDR"), AMOUNT).complete();
        assertThat(text(lines)).containsExactly("001 2010 D 500000.00", "002 2010 C 500000.00", "001 1900 C 500000.00",
                "002 1900 D 500000.00");
    }

    @Test
    void centralisedPositionsAreHeldAtHeadOffice() {
        List<JournalLine> lines = draft("ATM").debit(savings("001400000001", "IDR"), AMOUNT)
                .creditGl("1030", "001", "IDR", AMOUNT).complete();
        assertThat(text(lines)).contains("000 1030 C 500000.00", "001 1900 C 500000.00", "000 1900 D 500000.00");
    }

    @Test
    void zeroLinesDisappearAndMayLeaveNothingToPost() {
        assertThat(draft("TIC").debitGl("1010", "001", "IDR", BigDecimal.ZERO).creditGl("1020", "001", "IDR", BigDecimal.ZERO)
                .complete()).isEmpty();
    }

    @Test
    void anUnbalancedDraftIsRefused() {
        JournalDraft draft = draft("TRF").debit(savings("001400000001", "IDR"), AMOUNT);
        assertThatThrownBy(draft::complete).isInstanceOf(NxException.class).hasMessageContaining("UNBALANCED_JOURNAL");
    }

    @Test
    void aControlAccountCannotMoveWithoutItsCustomerAccount() {
        assertThatThrownBy(() -> draft("GLJ").debitGl("2010", "001", "IDR", AMOUNT)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void rupiahLinesCarryNoSen() {
        assertThatThrownBy(() -> draft("TRF").debit(savings("001400000001", "IDR"), new BigDecimal("10.50")))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
