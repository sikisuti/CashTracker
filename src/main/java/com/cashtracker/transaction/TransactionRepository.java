package com.cashtracker.transaction;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Set;

public interface TransactionRepository extends JpaRepository<Transaction, Long> {

    /**
     * Transactions belonging to one day, earliest first. Keyed on the daily balance's id rather
     * than its date so the query never has to compare SQLite's text-stored date column.
     * {@code transaction_datetime} is nullable; those rows sort first.
     */
    List<Transaction> findByDailyBalanceIdOrderByTransactionDateTimeAscIdAsc(Long dailyBalanceId);

    /**
     * Which of the given bank identifiers are already stored -- the duplicate check an .xlsx import
     * makes once for the whole file, rather than a query per row.
     *
     * <p>Returns the identifiers themselves and not the transactions holding them: the caller only
     * asks whether it already has each one, and loading the entities to answer that would be so
     * much wasted work. Transactions with no bank identifier can never match, since {@code IN}
     * never holds for NULL.
     */
    @Query("select t.bankId from Transaction t where t.bankId in :bankIds")
    Set<String> findStoredBankIds(@Param("bankIds") Collection<String> bankIds);
}
