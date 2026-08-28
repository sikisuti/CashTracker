package com.cashtracker.search;

import com.cashtracker.correction.CorrectionRepository;
import com.cashtracker.transaction.TransactionRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.stream.Stream;

/**
 * Finds the transactions and corrections whose text mentions what was searched for.
 *
 * <p>Both kinds of row come back in one list, newest day first: what one is looking for is an
 * amount one half-remembers, and which of the two tables it ended up in is exactly what one does
 * not know. A transaction is searched by its comment and by its owner -- the other side of the
 * payment, which is often the only word one remembers about it -- and a correction by its comment,
 * which is all the text it has.
 */
@Service
public class SearchService {

    /**
     * Day first, and within a day the latest known time. A correction has no time of day and nor
     * has every transaction, so those fall to the end of their day rather than to the top of it;
     * the kind and the id settle what is left, so that the same search twice gives the same list.
     */
    private static final Comparator<SearchHitDto> NEWEST_FIRST =
            Comparator.comparing(SearchHitDto::date, Comparator.reverseOrder())
                    .thenComparing(SearchHitDto::dateTime,
                            Comparator.nullsLast(Comparator.reverseOrder()))
                    .thenComparing(SearchHitDto::kind)
                    .thenComparing(SearchHitDto::id, Comparator.reverseOrder());

    private final TransactionRepository transactions;
    private final CorrectionRepository corrections;

    public SearchService(TransactionRepository transactions, CorrectionRepository corrections) {
        this.transactions = transactions;
        this.corrections = corrections;
    }

    /**
     * Every transaction whose comment or owner contains {@code text}, and every correction whose
     * comment does, newest day first. Nothing at all for a blank search: the whole table is not an
     * answer to a question nobody asked, and it is the one search term that would return it.
     *
     * <p>Matching ignores case, the way the matching rules do, and for the same reason -- bank text
     * arrives shouted, and a search typed in lower case failing to find it would look broken. It is
     * done in Java rather than as a SQL {@code LIKE} because SQLite's case folding is ASCII-only:
     * "ÉLELMISZER" is not something it will match against "élelmiszer".
     */
    @Transactional(readOnly = true)
    public List<SearchHitDto> find(String text) {
        String needle = text == null ? "" : text.trim().toLowerCase(Locale.ROOT);
        if (needle.isEmpty()) {
            return List.of();
        }

        Stream<SearchHitDto> matchedTransactions = transactions.findAllWithDayAndCategory().stream()
                .filter(transaction -> contains(transaction.getComment(), needle)
                        || contains(transaction.getOwner(), needle))
                .map(SearchHitDto::from);

        Stream<SearchHitDto> matchedCorrections = corrections.findAllWithDayAndCategory().stream()
                .filter(correction -> contains(correction.getComment(), needle))
                .map(SearchHitDto::from);

        return Stream.concat(matchedTransactions, matchedCorrections)
                .sorted(NEWEST_FIRST)
                .toList();
    }

    /** @param needle already trimmed and lower-cased -- it is the same one for every row. */
    private static boolean contains(String haystack, String needle) {
        return haystack != null && haystack.toLowerCase(Locale.ROOT).contains(needle);
    }
}
