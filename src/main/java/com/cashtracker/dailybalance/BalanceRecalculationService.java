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
 * Works the balance of every day out again, from what the database now holds.
 *
 * <p><b>A day's balance is the day before's plus what the day moved by</b>, all the way down the
 * table. So a change to one day's movement is a change to every balance after it, and several
 * ordinary edits change one:
 *
 * <ul>
 *   <li>a correction written, rewritten, moved to another day or deleted;
 *   <li>a bank export imported, which is what a settled day's movement is made of, and which also
 *       settles the days it reached;
 *   <li>a day ticked reviewed or unticked, which decides whether the week ending on that day may be
 *       sampled as history (see {@link ExpectedMovement}) -- and so what every projected day after
 *       it is expected to cost.
 * </ul>
 *
 * <p>Each of those calls {@link #recalculate()} inside its own transaction, so what is stored and
 * what is shown cannot come apart: a write that lands and a recalculation that does not would
 * leave the figures saying something no rule in the app accounts for.
 *
 * <h2>A reviewed day is not an anchor</h2>
 *
 * <p>The tick says a day was gone over: it takes no further edit, and its movement is what was
 * booked to it, never a projection. It does not pin the balance. A reviewed day's figure is worked
 * out like any other, so an edit made to a day before it -- once that day is unticked to take it --
 * reaches it and every day after. What pins a figure is {@code balanceSetManually}, somebody's own
 * balance typed in for a day.
 *
 * <h2>What a day moves by</h2>
 *
 * <p>Its transactions plus whatever corrections claim none of them, those marked <em>only
 * move</em> left out. That is what a correction is: a manual adjustment unless it is paired, and
 * then it only re-files money the transactions already account for. It is put together from
 * {@link UnpairedSpendService}'s figure, which is the day list's last column -- the transactions
 * less what the corrections claiming any of them are worth -- and the corrections added back on
 * top ({@link CorrectionRepository#sumAmountsPerDay}). A projected day has no transactions, so its
 * first half is what days around that time of the month have historically cost instead.
 *
 * <h2>The buffer does not apply here</h2>
 *
 * <p>{@code BalancePredictionService} leaves the next couple of months alone, and this does not.
 * The buffer is there to stop a run <em>deleting</em> corrections somebody entered by hand, and
 * those are entered on the days just ahead -- exactly the days it protects. Nothing is deleted
 * here, and a correction whose day's balance never moved would be a correction with no effect, so
 * a recalculation covers every day there is. The practical upshot is that the step at the buffer's
 * edge that a projection run leaves behind is worked away by the first edit after it.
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
     * Rewrites the balance of every day after the earliest one stored, and says how many changed.
     *
     * <p>The earliest day stands as it is and the walk begins the day after: nothing precedes it to
     * build its figure on -- what the account opened at is not in the database.
     *
     * <p>A day whose <b>{@code balanceSetManually}</b> is set is read rather than written. It is
     * somebody's own figure, and the balance found there is what the days after it build on, so it
     * shifts everything following it rather than being worked away. A reviewed day is written like
     * any other -- see the class comment.
     *
     * <p>Only the days whose figure actually moved are saved. Most edits shift a stretch of days and
     * leave the rest as they were, and there is no sense writing thousands of rows to change a few
     * hundred.
     */
    @Transactional
    public int recalculate() {
        // Whatever the caller has just written is part of what this reads: a correction saved a
        // moment ago is still only in the persistence context, and the grouped totals below are
        // queries against the tables it has not reached yet.
        correctionRepository.flush();

        NavigableMap<LocalDate, DailyBalance> days = new TreeMap<>();
        dailyBalanceRepository.findAll().forEach(day -> days.put(day.getDate(), day));
        if (days.size() < 2) {
            // The earliest day is never written, so with no day after it there is nothing to do.
            return 0;
        }

        Map<Long, Long> spend = unpairedSpend.perDay();
        ExpectedMovement expected = ExpectedMovement.over(days, spend);
        Map<LocalDate, Long> corrections = correctionsByDate(days);

        long balance = days.firstEntry().getValue().getBalance();
        List<DailyBalance> changed = new ArrayList<>();
        for (DailyBalance day : days.tailMap(days.firstKey(), false).values()) {
            if (day.isBalanceSetManually()) {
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
        log.debug("Recalculated the balances after {}, rewriting {}", days.firstKey(), changed.size());
        return changed.size();
    }

    /**
     * What a day moved by before its own corrections are counted: its transactions, less what the
     * corrections claiming any of them are worth -- and on a projected day, which has no
     * transactions, what days around that time of the month have historically cost.
     *
     * <p>A reviewed day is never taken as projected, whatever its flag says: somebody went over what
     * was booked to it, and that is what it moved by.
     *
     * <p>Both come from {@link UnpairedSpendService}, which is the same pair of readings the day
     * list shows in its last column, so the step from one day's balance to the next is the figure
     * the row beside it names. The corrections claiming transactions are added straight back on by
     * the caller: a paired correction only re-files money the transactions already account for, so
     * it must not move the balance twice -- nor take it away.
     */
    private static long movementOf(
            DailyBalance day, Map<Long, Long> spend, ExpectedMovement expected) {
        return day.isPredicted() && !day.isReviewed()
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
}
