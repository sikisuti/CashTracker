package com.cashtracker.dailybalance;

/**
 * Body of {@code PUT /api/daily-balances/{date}/corrections/{correctionId}/claimed-transaction},
 * naming the transaction a correction standing on a later day turns out to have been. Storing it
 * moves the correction onto that transaction's day and pairs the two, which is why the id is all
 * the request carries: everything else about the move follows from the transaction named. An
 * omitted id is rejected rather than read as none, which would silently make the request a move to
 * nowhere.
 */
public record ClaimTransactionRequest(Long transactionId) {
}
