package com.cashtracker.dailybalance;

/**
 * Body of {@code POST /api/daily-balances/{date}/corrections}. The category is named rather than
 * numbered, as it is everywhere else a day's rows are read. Amount and flag are boxed so an
 * omitted field is rejected rather than silently read as zero or false -- a correction of nought
 * forints, or one quietly counted as new money, is not what the caller meant to write.
 *
 * <p>Pairing is not set here: a correction is added first and paired afterwards, from the panel
 * that now lists it beside the day's transactions.
 */
public record NewCorrectionRequest(String category, String comment, Long amount, Boolean onlyMove) {
}
