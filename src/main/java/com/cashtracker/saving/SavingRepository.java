package com.cashtracker.saving;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface SavingRepository extends JpaRepository<Saving, Long> {

    /**
     * Every saving, earliest span first -- the order the ladder of figures reads in, and the one
     * the dialog lists them in.
     *
     * <p>All of them, never a date range: there are a few dozen rows at most, the curve needs a
     * year of days answered at once, and a range query would have to compare SQLite's text-stored
     * dates (see V1's comments). The spans are applied in memory instead.
     */
    List<Saving> findAllByOrderByFromAscIdAsc();
}
