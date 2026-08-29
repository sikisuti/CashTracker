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

    /**
     * Every day's transactions added up, leaving out the ones a correction re-categorises. This is
     * what the balance projection reads history through: what a day actually cost, before any
     * manual adjustment claimed part of it.
     *
     * <p>A transaction some correction claims is left out entirely rather than counted at its
     * remaining value. A pairing says that row is not the account of what happened -- the
     * correction is -- so a projection of what days normally cost should not see it at all. Which
     * correction claims it does not matter, so the subquery only asks whether any does.
     *
     * <p>Read for the whole table in one grouped query rather than a query per day: the projection
     * reads a seven-day window for every day of a year ahead, and consecutive windows overlap in
     * six days out of seven. Days holding no unpaired transaction are absent from the result rather
     * than zero; the caller knows which days it asked about and reads a missing one as nothing
     * moved.
     */
    @Query("""
            select new com.cashtracker.transaction.DailyAmountSum(t.dailyBalance.id, sum(t.amount))
            from Transaction t
            where not exists (
                select pt.id from Correction c join c.pairedTransactions pt where pt.id = t.id)
            group by t.dailyBalance.id
            """)
    List<DailyAmountSum> sumUnpairedAmountsPerDay();
}
