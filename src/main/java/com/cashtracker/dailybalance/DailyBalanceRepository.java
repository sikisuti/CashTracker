package com.cashtracker.dailybalance;

import org.springframework.data.jpa.repository.JpaRepository;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

public interface DailyBalanceRepository extends JpaRepository<DailyBalance, Long> {

    Optional<DailyBalance> findByDate(LocalDate date);

    /**
     * Half-open date range: {@code fromInclusive <= date < toExclusive}.
     * <p>
     * Deliberately not {@code findByDateBetween}. SQLite stores the date column as text and
     * compares it lexicographically, while the column's actual content is a full
     * "YYYY-MM-DD HH:MM:SS.fff" timestamp (see V1__create_schema.sql). A closed upper bound is
     * therefore only correct if the bound parameter happens to be rendered with the same time
     * suffix as the stored values -- a bare "YYYY-MM-DD" would sort before, and so exclude, the
     * matching row. A half-open upper bound gives the right answer under either rendering.
     */
    List<DailyBalance> findByDateGreaterThanEqualAndDateLessThanOrderByDateAsc(
            LocalDate fromInclusive, LocalDate toExclusive);

    /**
     * The latest stored day strictly before {@code date}, so a day being created can carry its
     * balance forward. Strictly-less-than for the same reason the range above is half-open: the
     * comparison is textual, and an exclusive bound is right whether the parameter is rendered as a
     * bare "YYYY-MM-DD" or with the stored rows' time suffix.
     */
    Optional<DailyBalance> findFirstByDateLessThanOrderByDateDesc(LocalDate date);

    /**
     * Days still marked predicted that fall before {@code toExclusive}. An import uses this to
     * settle everything the bank has now accounted for: once transactions are booked up to a date,
     * no day up to it is a projection any more.
     *
     * <p>Exclusive upper bound for the same reason as the range above -- see that comment; pass the
     * day after the last one to include.
     */
    List<DailyBalance> findByPredictedTrueAndDateLessThan(LocalDate toExclusive);
}
