package com.cashtracker.correction;

import com.cashtracker.transaction.DailyAmountSum;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;

public interface CorrectionRepository extends JpaRepository<Correction, Long> {

    /**
     * Corrections belonging to one day, oldest first. Keyed on the daily balance's id rather than
     * its date so the query never has to compare SQLite's text-stored date column.
     */
    List<Correction> findByDailyBalanceIdOrderByIdAsc(Long dailyBalanceId);

    /**
     * Empties the correction-to-transaction join table. Needed by the legacy import's wipe, which
     * deletes corrections in batch: that issues a bare DELETE, which leaves the join rows behind,
     * and SQLite does not enforce the foreign key that would otherwise cascade them away.
     */
    @Modifying
    @Query(value = "DELETE FROM correction_paired_transactions", nativeQuery = true)
    void deleteAllPairedTransactions();

    /**
     * Every correction, with the day it belongs to and its category already loaded -- the search's
     * read of the whole table, in one query rather than one per distinct day and category on top.
     * See {@code TransactionRepository#findAllWithDayAndCategory()} for why the search filters in
     * Java rather than in SQL.
     */
    @Query("select c from Correction c join fetch c.dailyBalance join fetch c.category")
    List<Correction> findAllWithDayAndCategory();

    /**
     * Every correction on the given days. The balance projection reads this for the days it is
     * about to rewrite, and clears the lot before working them out again: a projected day is
     * rebuilt from scratch, so whatever was hanging off it -- the last run's own output, or a
     * forecast some earlier tool left there -- goes with the figures it was part of.
     *
     * <p>Returns the entities rather than deleting them in bulk on purpose: deleted through the
     * persistence context, Hibernate empties the pairing collection each one owns first, which
     * SQLite would not cascade. A bulk delete would leave the join rows behind.
     */
    List<Correction> findByDailyBalanceIdIn(Collection<Long> dailyBalanceIds);

    /**
     * The corrections filed under one category on {@code fromInclusive} and the days after it,
     * oldest day first. What the day panel offers while a correction is being written against a
     * transaction: a movement already expected further on -- by the projection, or by whoever
     * dragged it there -- which this transaction turns out to have been. Passed the day after the
     * transaction's own, since a correction already sitting on that day is paired from the panel
     * rather than brought forward to it.
     *
     * <p>Only the rows that move could actually be made on are listed, so nothing is offered that
     * could only be refused: one already claiming transactions cannot leave its day (those are
     * that day's rows, and they stay there), and neither may anything on a day already reviewed.
     *
     * <p>{@code >=} against a text-stored date column is right whichever way the parameter renders
     * -- see {@code DailyBalanceRepository} for why a closed <em>upper</em> bound would not be. The
     * day and the category are fetched along with each row: the list names both, and one query
     * beats one per distinct day and category on top of it.
     */
    @Query("""
            select c from Correction c
            join fetch c.dailyBalance day
            join fetch c.category category
            where category.name = :category
              and day.date >= :fromInclusive
              and day.reviewed = false
              and c.pairedTransactions is empty
            order by day.date asc, c.id asc
            """)
    List<Correction> findUnclaimedFrom(String category, LocalDate fromInclusive);

    /**
     * Every day's corrections added up -- what they add to that day's balance.
     *
     * <p>What a predicted day is worth is the day before plus what it is expected to move by plus
     * this ({@link com.cashtracker.dailybalance.BalanceRecalculationService}), so this is read for
     * the whole table at once: a recalculation walks every predicted day there is.
     *
     * <p>The ones marked <em>only move</em> are left out. Such a correction is not new money -- it
     * files money the day already holds under another category, which is what the form that writes
     * one says of it -- so counting it would move the balance by an amount nothing was paid.
     *
     * <p>Except where it claims transactions. What the day moved by is its transactions less what
     * the corrections claiming any of them are worth ({@link #sumPairedAmountsPerDay}, which asks
     * nothing about the flag), plus this -- so a paired correction left out here would take its
     * transaction's money off the day altogether. A paired correction is never new money in the
     * first place; adding it back is what puts its transaction's amount where it belongs. The
     * savings transfers the CashCounter import brought in are exactly such rows, and each of them
     * used to be a whole transfer missing from the balances after it.
     *
     * <p>Days holding no correction that counts are absent from the result rather than zero, as in
     * every other grouped total here.
     */
    @Query("""
            select new com.cashtracker.transaction.DailyAmountSum(c.dailyBalance.id, sum(c.amount))
            from Correction c
            where c.onlyMove = false or c.pairedTransactions is not empty
            group by c.dailyBalance.id
            """)
    List<DailyAmountSum> sumAmountsPerDay();

    /**
     * Every day's <em>paired</em> corrections added up -- the ones re-categorising at least one of
     * that day's transactions. The other half of the day list's spending column: subtracted from
     * the day's transaction total, it leaves the spending no correction accounts for.
     *
     * <p>A correction's own amount, not the amount of the transactions it claims, and that is the
     * point. The two agree whenever the pairing was made in the app, which rewrites the amount to
     * their sum, but a correction brought in from CashCounter may be worth only part of the row it
     * claims -- one bank charge split across two categories, or a cash withdrawal only some of
     * which was a known expense. Taking off what the correction is worth counts that remainder as
     * spending; dropping the transaction entire would lose it.
     *
     * <p>Corrections claiming nothing are left out: they are adjustments in their own right, not an
     * account of a transaction, and nothing in the transaction total answers to them. Days holding
     * no paired correction are absent from the result rather than zero.
     */
    @Query("""
            select new com.cashtracker.transaction.DailyAmountSum(c.dailyBalance.id, sum(c.amount))
            from Correction c
            where c.pairedTransactions is not empty
            group by c.dailyBalance.id
            """)
    List<DailyAmountSum> sumPairedAmountsPerDay();
}
