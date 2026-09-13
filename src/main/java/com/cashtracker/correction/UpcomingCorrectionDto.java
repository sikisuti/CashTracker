package com.cashtracker.correction;

import java.time.LocalDate;

/**
 * One correction standing on a day ahead, as the "new correction" form lists it when the form was
 * opened against a transaction. Not {@link CorrectionDto}: that one describes a correction inside
 * the day panel, where the day is the panel's own and goes without saying, whereas the whole point
 * of these is that they sit somewhere else -- so the day is the field the list is read by, and the
 * flags the panel shows are no part of what is being chosen between.
 */
public record UpcomingCorrectionDto(
        Long id,
        /** The day the correction is filed under, which is the day it would be brought from. */
        LocalDate date,
        String category,
        String comment,
        long amount) {

    public static UpcomingCorrectionDto from(Correction correction) {
        return new UpcomingCorrectionDto(
                correction.getId(),
                correction.getDailyBalance().getDate(),
                correction.getCategory().getName(),
                correction.getComment(),
                correction.getAmount());
    }
}
