package com.cashtracker.correction;

import com.cashtracker.transaction.Transaction;

import java.util.List;

/** A manual balance adjustment on one day, as shown in that day's detail view. */
public record CorrectionDto(
        Long id,
        String category,
        String comment,
        long amount,
        boolean onlyMove,
        /** Ids of the transactions this correction re-categorises; empty when it stands alone. */
        List<Long> pairedTransactionIds) {

    public static CorrectionDto from(Correction correction) {
        return new CorrectionDto(
                correction.getId(),
                correction.getCategory().getName(),
                correction.getComment(),
                correction.getAmount(),
                correction.isOnlyMove(),
                correction.getPairedTransactions().stream().map(Transaction::getId).toList());
    }
}
