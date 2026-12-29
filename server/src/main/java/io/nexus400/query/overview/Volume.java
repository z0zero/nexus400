package io.nexus400.query.overview;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonUnwrapped;
import io.nexus400.query.CurrencyAmount;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.List;
import java.util.SortedMap;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Number and value of journals.
 *
 * @param values sum of the journal amounts per currency
 */
public record Volume(long journalCount, List<CurrencyAmount> values) {

    /** Journals that share date, channel, code and currency. */
    record Group(LocalDate businessDate, String channel, String txnCode, CurrencyAmount value, long journalCount) {
    }

    public record OfChannel(String channel, @JsonUnwrapped Volume volume) {
    }

    public record OfTxnCode(String txnCode, @JsonUnwrapped Volume volume) {
    }

    public record OfDate(LocalDate businessDate, @JsonUnwrapped Volume volume) {
    }

    /** The journals of one date, in total and split in two ways. */
    public record OfDay(@JsonUnwrapped Volume total, @JsonProperty("byChannel") List<OfChannel> channels,
            @JsonProperty("byTxnCode") List<OfTxnCode> txnCodes) {

        static OfDay of(List<Group> groups, Comparator<String> currencyOrder) {
            return new OfDay(Volume.of(groups, currencyOrder),
                    by(groups, Group::channel, currencyOrder).entrySet().stream()
                            .map(part -> new OfChannel(part.getKey(), part.getValue())).toList(),
                    by(groups, Group::txnCode, currencyOrder).entrySet().stream()
                            .map(part -> new OfTxnCode(part.getKey(), part.getValue())).toList());
        }
    }

    static Volume of(List<Group> groups, Comparator<String> currencyOrder) {
        return new Volume(groups.stream().mapToLong(Group::journalCount).sum(),
                CurrencyAmount.totals(groups.stream().map(Group::value), currencyOrder));
    }

    static <K extends Comparable<? super K>> SortedMap<K, Volume> by(List<Group> groups, Function<Group, K> key,
            Comparator<String> currencyOrder) {
        return groups.stream().collect(Collectors.groupingBy(key, TreeMap::new,
                Collectors.collectingAndThen(Collectors.toList(), part -> Volume.of(part, currencyOrder))));
    }
}
