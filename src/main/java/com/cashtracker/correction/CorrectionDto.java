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
        /**
         * Whether the balance projection wrote this one. Shown as such, because the next run
         * replaces every generated correction: an edit made to one here would not survive it.
         */
        boolean generated,
        /** Ids of the transactions this correction re-categorises; empty when it stands alone. */
        List<Long> pairedTransactionIds) {

    public static CorrectionDto from(Correction correction) {
        return new CorrectionDto(
                correction.getId(),
                correction.getCategory().getName(),
                correction.getComment(),
                correction.getAmount(),
                correction.isOnlyMove(),
                correction.isGenerated(),
                correction.getPairedTransactions().stream().map(Transaction::getId).toList());
    }
}
