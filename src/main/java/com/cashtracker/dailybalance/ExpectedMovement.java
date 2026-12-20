package com.cashtracker.dailybalance;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;

/**
 * What a day is expected to move by on the strength of history alone -- the everyday spending
 * nobody plans, read off the days already stored.
 *
 * <p>One day's figure is the average of up to {@value #SAMPLES} samples, taken one, two, three...
 * months back from it. Each sample is the week centred on that date -- the date itself and
 * {@value #WINDOW_RADIUS} days either side -- reduced to what it moved per day. Sampling the same
 * date in earlier months rather than the days immediately before is what makes the figure follow
 * the shape of a month: a projection for the 5th is built from earlier 5ths, so a charge landing
 * then is in the sample rather than smeared across it.
 *
 * <p>Samples are only taken from weeks that have been reviewed -- specifically, weeks whose last
 * day is. An unreviewed week is one nobody has checked against the bank yet, so what it holds may
 * be only part of what happened, and averaging a half-recorded week in would drag the figure
 * towards zero. Such a week is stepped over and the walk carries on a month further back; it is a
 * missing day that ends the walk, since past a gap in the record there is nothing dependable left
 * to read.
 *
 * <p>Lives here rather than in {@code prediction} because it is a statement about daily balances,
 * read off the ones already stored, and two callers ask it: the balance projection, which turns it
 * into the figures it writes, and {@link UnpairedSpendService#movementOf}, which adds it to every
 * day not yet reviewed -- the figure the day list shows in its last column and the recalculation
 * moves the balance by.
 *
 * <p>Holds the maps it is given rather than copying them, and reads them at every call. The
 * projection relies on that: it adds the days it creates to the same map as it walks forward, and a
 * day it created is a day that exists -- unreviewed, so no sample is taken from it, but not the gap
 * in the record that would end a walk early.
 */
public final class ExpectedMovement {

    /** How many monthly samples a day's figure is averaged from, at most. */
    public static final int SAMPLES = 6;

    /** Days either side of a sample's centre date. */
    public static final int WINDOW_RADIUS = 3;

    /** The sample window: the centre date and {@value #WINDOW_RADIUS} days each way. */
    public static final int WINDOW_DAYS = 2 * WINDOW_RADIUS + 1;

    private final NavigableMap<LocalDate, DailyBalance> days;
    private final Map<Long, Long> movements;

    private ExpectedMovement(NavigableMap<LocalDate, DailyBalance> days, Map<Long, Long> movements) {
        this.days = days;
        this.movements = movements;
    }

    /**
     * Reads history out of the days stored and what each of them moved by.
     *
     * @param days every stored day by date -- read live, so a caller adding to it as it goes is
     *             sampling against the map as it then stands
     * @param movements what each day cost that no correction accounts for, keyed by the day's id,
     *                  as {@link UnpairedSpendService#perDay()} gives it. A day absent from it
     *                  moved by nothing.
     */
    public static ExpectedMovement over(NavigableMap<LocalDate, DailyBalance> days, Map<Long, Long> movements) {
        return new ExpectedMovement(days, movements);
    }

    /**
     * What one day is expected to move by.
     *
     * <p>Every centre date is counted back from the day being asked about -- one month before it,
     * two, three -- rather than a month at a time from the date the walk has reached. Stepping from
     * the date reached would let a month too short to hold the day of the month cost the walk that
     * day for good: from the 31st, one step lands on the 30th of a thirty-day month and every step
     * after it is taken from the 30th. Counting from the original date instead clamps only the
     * months that are actually short, and the 31st comes back the moment a month has one. The walk
     * stops at the first month whose centre date has no row at all.
     *
     * <p>Falling short of {@value #SAMPLES} samples is not a failure: the average is taken over
     * however many were gathered, so a database holding only a few reviewed months still answers
     * from what it has. Only a walk that gathers none gives up, and then reports no movement rather
     * than inventing one.
     */
    public long on(LocalDate date) {
        List<Long> samples = new ArrayList<>(SAMPLES);

        int monthsBack = 0;
        while (samples.size() < SAMPLES) {
            monthsBack++;
            LocalDate centre = date.minusMonths(monthsBack);
            if (!days.containsKey(centre)) {
                break;
            }

            LocalDate last = centre.plusDays(WINDOW_RADIUS);
            DailyBalance lastDay = days.get(last);
            if (lastDay == null || !lastDay.isReviewed()) {
                continue;
            }

            long total = 0;
            for (LocalDate windowDate = centre.minusDays(WINDOW_RADIUS);
                    !windowDate.isAfter(last);
                    windowDate = windowDate.plusDays(1)) {
                DailyBalance windowDay = days.get(windowDate);
                if (windowDay != null) {
                    total += movements.getOrDefault(windowDay.getId(), 0L);
                }
            }

            // Divided by the whole window, not by the days of it the database happens to hold: a
            // day with no row is a day nothing moved on, and leaving it out would read a quiet week
            // as a short expensive one. Rounded half up rather than truncated: integer division
            // would shave up to a forint a day off every sample, always towards zero, and a year of
            // projected days adds those up.
            samples.add(Math.round((double) total / WINDOW_DAYS));
        }

        if (samples.isEmpty()) {
            return 0;
        }

        // Rounded half up for the reason each sample is: long division would truncate towards zero,
        // shaving up to a forint off every projected day.
        return Math.round(samples.stream().mapToLong(Long::longValue).average().orElseThrow());
    }
}
