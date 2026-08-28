package com.cashtracker.excelimport;

import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * One transaction as read out of the export, before anything is written. The parser produces the
 * whole list first so a file with a bad row anywhere in it imports nothing at all.
 *
 * @param date the booking date ("Könyvelés dátuma"), which is the day the transaction belongs to --
 *        not {@code transactionDateTime}, which is when it happened and can be days earlier.
 * @param bankId the bank's own identifier ("Banki azonosító"), on which a repeated import
 *        recognises a transaction it already holds; null when the export leaves the cell empty,
 *        which leaves nothing to recognise the row by.
 */
record ImportedRow(
        String accountNumber,
        String owner,
        String type,
        String comment,
        LocalDateTime transactionDateTime,
        LocalDate date,
        long amount,
        String bankId) {
}
