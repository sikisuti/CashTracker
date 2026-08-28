package com.cashtracker.correction;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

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
}
