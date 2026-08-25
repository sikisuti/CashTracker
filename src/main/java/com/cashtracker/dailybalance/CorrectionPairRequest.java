package com.cashtracker.dailybalance;

/**
 * Body of {@code PATCH /api/daily-balances/{date}/corrections/{correctionId}}, naming the
 * transaction the correction re-categorises. Boxed so an omitted field is rejected rather than
 * silently read as zero.
 */
public record CorrectionPairRequest(Long pairedTransactionId) {
}
