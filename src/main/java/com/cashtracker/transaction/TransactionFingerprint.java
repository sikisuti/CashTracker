package com.cashtracker.transaction;

import java.time.LocalDateTime;

/**
 * What tells one transaction of a day from another when no bank identifier can: who it was with,
 * what it was for, when it happened, and what it was worth.
 *
 * <p>The second duplicate check an .xlsx import makes matches on it, for the rows whose bank
 * identifier answered nothing -- every transaction stored before that column existed, and
 * everything the CashCounter import left behind, carries none.
 *
 * <p>The day is no part of it: the comparison is only ever made within one day, between the rows
 * the import would file there and the transactions already stored against it.
 */
public record TransactionFingerprint(
        String owner,
        String comment,
        LocalDateTime transactionDateTime,
        long amount) {
}
