package com.cashtracker.search;

import com.cashtracker.correction.Correction;
import com.cashtracker.transaction.Transaction;

import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * One row of a search result: a transaction or a correction, reduced to what the result list shows.
 *
 * <p>The two are listed together rather than in separate sections, so they have to be one shape.
 * Where they differ, the field a correction has nothing to put in is null rather than blank --
 * a correction has no counterparty, so {@link #owner()} is absent, not empty.
 */
public record SearchHitDto(
        SearchHitKind kind,
        Long id,
        /** The day the row belongs to, which is what the results are ordered by. */
        LocalDate date,
        /**
         * When the transaction happened, where that is known. Null for every correction -- they are
         * an adjustment to a day, not an event at a time -- and for transactions stored without one.
         */
        LocalDateTime dateTime,
        long amount,
        /** Null for a transaction no category has been worked out for; a correction always has one. */
        String category,
        String comment,
        /** The other side of the transaction; null for a correction. */
        String owner) {

    public static SearchHitDto from(Transaction transaction) {
        return new SearchHitDto(
                SearchHitKind.TRANSACTION,
                transaction.getId(),
                transaction.getDailyBalance().getDate(),
                transaction.getTransactionDateTime(),
                transaction.getAmount(),
                transaction.getCategory() == null ? null : transaction.getCategory().getName(),
                transaction.getComment(),
                transaction.getOwner());
    }

    public static SearchHitDto from(Correction correction) {
        return new SearchHitDto(
                SearchHitKind.CORRECTION,
                correction.getId(),
                correction.getDailyBalance().getDate(),
                null,
                correction.getAmount(),
                correction.getCategory().getName(),
                correction.getComment(),
                null);
    }
}
