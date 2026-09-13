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
     * The fingerprints of the transactions stored against one day -- the second duplicate check an
     * .xlsx import makes, asked once per day of the file, for the rows the bank identifier left
     * unanswered.
     *
     * <p>Four columns rather than the entities: the import only asks whether it holds each row
     * already, and loading a day's transactions with the category of every one of them to answer
     * that would be so much wasted work. Keyed on the daily balance's id rather than the date, as
     * every other per-day query is, so SQLite's text-stored date column is never compared.
     */
    @Query("""
            select new com.cashtracker.transaction.TransactionFingerprint(
                t.owner, t.comment, t.transactionDateTime, t.amount)
            from Transaction t
            where t.dailyBalance.id = :dayId
            """)
    List<TransactionFingerprint> findFingerprintsByDailyBalanceId(@Param("dayId") Long dayId);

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
     * Every day's transactions added up, all of them -- claimed by a correction or not.
     *
     * <p>Half of what a day cost that no correction accounts for: from this total
     * {@code UnpairedSpendService#perDay} takes off what the corrections claiming any of those rows
     * are worth, and the remainder is the spending nothing answers to. The subtraction is by amount
     * rather than by row on purpose -- a correction need not be worth the whole of the transaction
     * it claims, and what it leaves behind is spending like any other -- so this query deliberately
     * filters nothing out.
     *
     * <p>Read for the whole table in one grouped query rather than a query per day: the balance
     * projection reads a seven-day window for every day of a year ahead, and consecutive windows
     * overlap in six days out of seven. Days holding no transaction are absent from the result
     * rather than zero; the caller knows which days it asked about and reads a missing one as
     * nothing moved.
     */
    @Query("""
            select new com.cashtracker.transaction.DailyAmountSum(t.dailyBalance.id, sum(t.amount))
            from Transaction t
            group by t.dailyBalance.id
            """)
    List<DailyAmountSum> sumAmountsPerDay();
}
