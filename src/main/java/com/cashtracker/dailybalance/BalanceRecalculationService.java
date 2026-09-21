package com.cashtracker.dailybalance;

import com.cashtracker.correction.CorrectionRepository;
import com.cashtracker.transaction.DailyAmountSum;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;
import java.util.TreeMap;

/**
 * Works the balance of every day nobody has checked out again, from what the database now holds.
 *
 * <p><b>A reviewed day is the anchor.</b> Ticking a day reviewed is somebody saying its balance
 * agrees with the bank, so that figure is left exactly as it stands and every day after it is
 * built on it, one day's movement at a time, until the next reviewed day takes over. An unreviewed
 * day's balance, settled or projected, is nothing but that arithmetic, so it stops being true the
 * moment any of the rows it is worked out from change -- and several ordinary edits change them:
 *
 * <ul>
 *   <li>a correction written, rewritten, moved to another day or deleted;
 *   <li>a bank export imported, which is what an unreviewed settled day's movement is made of, and
 *       which also settles the days it reached;
 *   <li>a day ticked reviewed or unticked, which is what decides where the arithmetic is anchored
 *       -- and, on top of that, whether the week ending on that day may be sampled as history at
 *       all (see {@link ExpectedMovement}).
 * </ul>
 *
 * <p>Each of those calls {@link #recalculate()} inside its own transaction, so what is stored and
 * what is shown cannot come apart: a write that lands and a recalculation that does not would
 * leave the figures saying something no rule in the app accounts for.
 *
 * <h2>What a day moves by</h2>
 *
 * <p>The figure the day list shows in its last column, plus what the day's corrections add. The
 * first half is {@link UnpairedSpendService}'s: a settled day's transactions less what the
 * corrections claiming any of them are worth, and for a projected day -- which has no transactions
 * -- what days around that time of the month have historically cost. The second is the corrections
 * themselves. Put together, a settled day moves by its transactions plus whatever corrections
 * claim none of them, which is what a correction is: a manual adjustment, unless it is paired, and
 * then it only re-files money the transactions already account for.
 *
 * <h2>The buffer does not apply here</h2>
 *
 * <p>{@code BalancePredictionService} leaves the next couple of months alone, and this does not.
 * The buffer is there to stop a run <em>deleting</em> corrections somebody entered by hand, and
 * those are entered on the days just ahead -- exactly the days it protects. Nothing is deleted
 * here, and a correction whose day's balance never moved would be a correction with no effect, so
 * a recalculation covers every unreviewed day there is. The practical upshot is that the step at
 * the buffer's edge that a projection run leaves behind is worked out away by the first edit after
 * it.
 *
 * <p>Days are rewritten, never created: the horizon and the recurring movements to fill it with
 * come out of a predictions file, which is the projection's business. This only restates the days
 * already there.
 */
@Service
public class BalanceRecalculationService {

    private static final Logger log = LoggerFactory.getLogger(BalanceRecalculationService.class);

    private final DailyBalanceRepository dailyBalanceRepository;
    private final CorrectionRepository correctionRepository;
    private final UnpairedSpendService unpairedSpend;

    BalanceRecalculationService(DailyBalanceRepository dailyBalanceRepository,
            CorrectionRepository correctionRepository, UnpairedSpendService unpairedSpend) {
        this.dailyBalanceRepository = dailyBalanceRepository;
        this.correctionRepository = correctionRepository;
        this.unpairedSpend = unpairedSpend;
    }

    /**
     * Rewrites the balance of every unreviewed day from the first one on, and says how many
     * changed.
     *
     * <p>The walk starts at the earliest day nobody has reviewed and runs to the last day stored,
     * taking the balance of the day before it as what to build on. Everything before that has been
     * checked against the bank and is not read again.
     *
     * <p>Two kinds of day inside the walk are read rather than written. A <b>reviewed</b> one is
     * somebody's word that the figure is right, which is the whole point of the tick; one whose
     * <b>{@code balanceSetManually}</b> is set is somebody's own figure for a day still to come.
     * Either way the balance found there is what the days after it build on, so such a figure
     * shifts everything following it rather than being worked away.
     *
     * <p>So is the earliest day stored, when the walk starts there: nothing precedes it to build
     * its figure on -- what the account opened at is not in the database -- so it stands as it is
     * and the walk begins the day after.
     *
     * <p>Only the days whose figure actually moved are saved. Most edits shift a handful and leave
     * a year of days as they were, and there is no sense writing four hundred rows to change six.
     */
    @Transactional
    public int recalculate() {
        // Whatever the caller has just written is part of what this reads: a correction saved a
        // moment ago is still only in the persistence context, and the grouped totals below are
        // queries against the tables it has not reached yet.
        correctionRepository.flush();

        NavigableMap<LocalDate, DailyBalance> days = new TreeMap<>();
        dailyBalanceRepository.findAll().forEach(day -> days.put(day.getDate(), day));

        LocalDate origin = firstUnreviewedDay(days);
        if (origin == null) {
            // Every day stored has been checked, so there is nothing here to work out.
            return 0;
        }

        Map<Long, Long> spend = unpairedSpend.perDay();
        ExpectedMovement expected = ExpectedMovement.over(days, spend);
        Map<LocalDate, Long> corrections = correctionsByDate(days);

        Map.Entry<LocalDate, DailyBalance> dayBefore = days.lowerEntry(origin);
        // Nothing before the first unreviewed day means nothing to build its own figure on, so it
        // is left standing and taken as the anchor instead -- see the note above.
        long balance = dayBefore == null ? days.get(origin).getBalance() : dayBefore.getValue().getBalance();
        LocalDate from = dayBefore == null ? origin.plusDays(1) : origin;

        List<DailyBalance> changed = new ArrayList<>();
        for (DailyBalance day : days.tailMap(from, true).values()) {
            if (day.isReviewed() || day.isBalanceSetManually()) {
                balance = day.getBalance();
                continue;
            }

            balance += movementOf(day, spend, expected) + corrections.getOrDefault(day.getDate(), 0L);
            if (day.getBalance() != balance) {
                day.setBalance(balance);
                changed.add(day);
            }
        }

        dailyBalanceRepository.saveAll(changed);
        log.debug("Recalculated the unreviewed days from {}, rewriting {} balance(s)", from, changed.size());
        return changed.size();
    }

    /**
     * What a day moved by before its own corrections are counted: its transactions on a settled
     * day, and on a projected one -- which has none -- what days around that time of the month have
     * historically cost.
     *
     * <p>Both come from {@link UnpairedSpendService}, which is the same pair of readings the day
     * list shows in its last column, so the step from one day's balance to the next is the figure
     * the row beside it names. A settled day's is its transactions less what the corrections
     * claiming any of them are worth, and those corrections are added straight back on by the
     * caller: a paired correction only re-files money the transactions already account for, so it
     * must not move the balance twice.
     */
    private static long movementOf(
            DailyBalance day, Map<Long, Long> spend, ExpectedMovement expected) {
        return day.isPredicted()
                ? expected.on(day.getDate())
                : spend.getOrDefault(day.getId(), 0L);
    }

    /**
     * What the corrections on each day add to it, by date. Keyed by date rather than by the day's
     * id because that is what the walk has in hand; the grouped query answers by id, as every
     * per-day total does, so the days map is what turns one into the other.
     */
    private Map<LocalDate, Long> correctionsByDate(NavigableMap<LocalDate, DailyBalance> days) {
        Map<Long, LocalDate> dates = new HashMap<>();
        days.forEach((date, day) -> dates.put(day.getId(), date));

        Map<LocalDate, Long> byDate = new HashMap<>();
        for (DailyAmountSum sum : correctionRepository.sumAmountsPerDay()) {
            LocalDate date = dates.get(sum.dailyBalanceId());
            if (date != null) {
                byDate.put(date, sum.amount());
            }
        }
        return byDate;
    }

    /** The earliest day nobody has reviewed, or null when every stored day has been. */
    private static LocalDate firstUnreviewedDay(NavigableMap<LocalDate, DailyBalance> days) {
        return days.values().stream()
                .filter(day -> !day.isReviewed())
                .map(DailyBalance::getDate)
                .findFirst()
                .orElse(null);
    }
}
