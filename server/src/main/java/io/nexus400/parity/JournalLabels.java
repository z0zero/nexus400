package io.nexus400.parity;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Names journals J1, J2 and so on in creation order.
 *
 * <p>Commands of a repeated step run in parallel, so their journals have no meaningful order. Within such a group the labels
 * follow the content instead.
 */
final class JournalLabels {

    /** Journal numbers of one repeated step, both ends included. */
    record Group(long first, long last) {
        boolean contains(long journalNo) {
            return first <= journalNo && journalNo <= last;
        }
    }

    private final Map<String, String> byReference = new HashMap<>();

    static JournalLabels assign(List<PostedJournal> inCreationOrder, List<Group> repeated) {
        JournalLabels labels = new JournalLabels();
        List<PostedJournal> ordered = new ArrayList<>(inCreationOrder);
        for (Group group : repeated) {
            int from = (int) ordered.stream().takeWhile(journal -> journal.journalNo() < group.first()).count();
            int to = from + (int) ordered.stream().filter(journal -> group.contains(journal.journalNo())).count();
            ordered.subList(from, to).sort(Comparator.comparing(PostedJournal::content));
        }
        ordered.forEach(journal -> labels.byReference.put(journal.reference(), "J" + (labels.byReference.size() + 1)));
        return labels;
    }

    /** The label, or null for a journal of the seed. */
    String of(String reference) {
        return byReference.get(reference);
    }

    /** The label, or the reference itself for a journal of the seed. */
    String orReference(String reference) {
        return byReference.getOrDefault(reference, reference);
    }

    int position(String reference) {
        return Integer.parseInt(byReference.get(reference).substring(1));
    }
}
