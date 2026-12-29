package io.nexus400.query.overview;

import io.nexus400.query.journal.JournalSummary;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/**
 * Where the bank or one of its branches stands right now.
 *
 * @param branch null for the whole bank
 * @param lastJournals newest first
 * @param dailyVolume ascending by date, only dates that have journals
 */
public record Overview(
        LocalDate businessDate,
        String branch,
        List<Deposits> depositsByCurrency,
        BigDecimal loansOutstandingIdr,
        Volume.OfDay today,
        int pendingApprovals,
        int openExceptions,
        List<JournalSummary> lastJournals,
        List<Volume.OfDate> dailyVolume) {

    /** Savings, giro and term deposit accounts. The opening is the balance before the first journal of the business date. */
    public record Deposits(String currency, int accountCount, BigDecimal opening, BigDecimal creditTotal, BigDecimal debitTotal,
            BigDecimal ledgerBalance) {
    }
}
