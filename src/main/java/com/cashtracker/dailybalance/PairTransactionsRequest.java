package com.cashtracker.dailybalance;

import java.util.List;

/**
 * Body of {@code PUT /api/daily-balances/{date}/corrections/{correctionId}/paired-transactions},
 * naming every transaction the correction re-categorises. An omitted list is rejected rather than
 * read as an empty one, which would silently release the pairings it was meant to set.
 */
public record PairTransactionsRequest(List<Long> transactionIds) {
}
