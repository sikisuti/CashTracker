package com.cashtracker.saving;

import java.time.LocalDate;

/**
 * One stored saving, as the savings dialog lists it and the balance curve reads it.
 *
 * @param from first day the amount counts, inclusive
 * @param to first day it no longer counts, exclusive -- null for a saving still standing
 */
public record SavingDto(Long id, LocalDate from, LocalDate to, long amount, String comment) {

    public static SavingDto from(Saving saving) {
        return new SavingDto(saving.getId(), saving.getFrom(), saving.getTo(), saving.getAmount(),
                saving.getComment());
    }
}
