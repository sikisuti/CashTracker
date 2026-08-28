package com.cashtracker.dailybalance;

import java.time.LocalDate;

/**
 * Body of {@code PUT /api/daily-balances/{date}/corrections/{correctionId}/day}, naming the day
 * the correction is to be filed under -- ISO "YYYY-MM-DD", as everywhere else a day is named. An
 * omitted date is rejected rather than read as the day in the path, which would quietly turn a
 * malformed move into a request that stores nothing and reports success.
 */
public record MoveCorrectionRequest(LocalDate date) {
}
