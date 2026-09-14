package com.cashtracker.legacyimport;

/**
 * One line of the legacy savings export, before anything about it is checked.
 *
 * <p>Dates are read as text and parsed afterwards so that a date that is not one names its own line
 * rather than failing the whole file with a Jackson message. The amount is boxed so a missing one
 * reads as absent rather than as a saving of nothing.
 */
record LegacySavingJson(String from, String to, Long amount, String comment) {
}
