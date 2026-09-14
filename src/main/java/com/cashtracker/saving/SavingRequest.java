package com.cashtracker.saving;

import java.time.LocalDate;

/**
 * Body of {@code POST /api/savings} and {@code PUT /api/savings/{id}} -- the same four fields
 * either way, since the dialog adds and edits a saving in the one form.
 *
 * <p>Every field is boxed so a missing one reads as absent rather than as zero or as today: an
 * amount of 0 is a saving that ran out, which is a different thing from a line that forgot to say.
 */
public record SavingRequest(LocalDate from, LocalDate to, Long amount, String comment) {
}
