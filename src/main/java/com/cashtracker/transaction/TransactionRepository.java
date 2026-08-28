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
     * Every transaction no category has been worked out for, which is the whole of what a newly
     * added matching rule may file. Read entire rather than filtered by keyword in SQL: matching
     * ignores case, and SQLite's own case folding is ASCII-only, so an accented keyword would come
     * back short. There are few uncategorised rows -- an import files the rest as it stores them.
     */
    List<Transaction> findByCategoryIsNull();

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

    /**
     * Every transaction, with the day it belongs to and its category already loaded.
     *
     * <p>For the search, which has to read the whole table: matching ignores case, and SQLite's own
     * case folding is ASCII-only, so an accented word would come back short from a SQL {@code LIKE}
     * and the filtering is done in Java instead. What the fetch joins buy is that reading every row
     * costs one query rather than one per distinct day and category on top -- both associations are
     * eager, and the search reads the date and the category name of every row it looks at.
     */
    @Query("select t from Transaction t join fetch t.dailyBalance left join fetch t.category")
    List<Transaction> findAllWithDayAndCategory();
}
