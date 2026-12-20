package com.cashtracker.dailybalance;

import com.cashtracker.correction.CorrectionRepository;
import com.cashtracker.transaction.DailyAmountSum;
import com.cashtracker.transaction.TransactionRepository;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;
import java.util.TreeMap;

/**
 * What each day cost that no correction accounts for -- the everyday spending, told apart from the
 * planned movements a correction is written against.
 *
 * <p>The one definition of that figure, and everything asking for it comes here: the column at the
 * end of a day row, and the history the balance projection averages to work out what a day still
 * ahead will cost ({@link ExpectedMovement}). The two used to read it differently, which meant a
 * settled day and a predicted one were not quite showing the same kind of number.
 *
 * <p>A day's is its transactions added up, less what the corrections claiming any of them are
 * worth. The subtraction is by <b>amount</b> rather than by row, and that is the whole point: a
 * correction need not be worth the whole of the transaction it claims -- a bank charge split across
 * two categories, a withdrawal only part of which was a known expense -- and what such a pairing
 * leaves behind is spending like any other. Dropping every claimed transaction entire would lose
 * that remainder, and lose it silently.
 *
 * <p>Corrections claiming nothing take no part. They are adjustments in their own right rather than
 * an account of a transaction, and nothing in the day's transactions answers to them.
 *
 * <p>That is the whole of it only for a <b>reviewed</b> day. Until a day is ticked, what was
 * booked to it may be only part of what it will turn out to have cost, so {@link ExpectedMovement}
 * -- the average of what the same date in the months before cost, by the reading above -- is added
 * on top of whatever transactions it already holds ({@link #movementOf}). A predicted day holds
 * none, so its figure is the forecast alone; a day an import has settled but nobody has gone over
 * yet carries both. The column therefore reads down the list as one thing: what a day cost once it
 * was checked, and what it is expected to cost before then.
 */
@Service
public class UnpairedSpendService {

    private final DailyBalanceRepository dailyBalanceRepository;
    private final TransactionRepository transactionRepository;
    private final CorrectionRepository correctionRepository;

    UnpairedSpendService(DailyBalanceRepository dailyBalanceRepository,
            TransactionRepository transactionRepository, CorrectionRepository correctionRepository) {
        this.dailyBalanceRepository = dailyBalanceRepository;
        this.correctionRepository = correctionRepository;
        this.transactionRepository = transactionRepository;
    }

    /**
     * What every stored day cost that no correction accounts for, keyed by the day's id.
     *
     * <p>Two grouped totals over the whole table, subtracted in memory: a day's transactions and
     * the corrections of that day which claim any of them. Read entire rather than day by day
     * because that is what the callers need -- the projection samples a seven-day window for every
     * day of a year ahead, and consecutive windows overlap in six days out of seven.
     *
     * <p>A day absent from the answer cost nothing; so does one present with a zero, which is what
     * a day whose every transaction is fully claimed comes back as. Callers read the two the same
     * way, so neither is worth telling apart.
     */
    public Map<Long, Long> perDay() {
        Map<Long, Long> spent = new HashMap<>();
        for (DailyAmountSum moved : transactionRepository.sumAmountsPerDay()) {
            spent.put(moved.dailyBalanceId(), moved.amount());
        }
        for (DailyAmountSum claimed : correctionRepository.sumPairedAmountsPerDay()) {
            spent.merge(claimed.dailyBalanceId(), -claimed.amount(), Long::sum);
        }
        return spent;
    }

    /**
     * The figure for each of the given days, by date. A day the caller asked about is always in the
     * answer, zero standing for a day nothing is known to have moved on.
     *
     * <p>The whole of {@code daily_balances} is read only when some day asked about is unreviewed
     * -- a forecast is built from the months before it, a reviewed day's figure from its own rows.
     */
    Map<LocalDate, Long> forDays(Collection<DailyBalance> days) {
        if (days.isEmpty()) {
            return Map.of();
        }

        Map<Long, Long> spent = perDay();
        ExpectedMovement expected = null;
        if (days.stream().anyMatch(day -> !day.isReviewed())) {
            NavigableMap<LocalDate, DailyBalance> stored = new TreeMap<>();
            dailyBalanceRepository.findAll().forEach(day -> stored.put(day.getDate(), day));
            expected = ExpectedMovement.over(stored, spent);
        }

        Map<LocalDate, Long> spend = new HashMap<>();
        for (DailyBalance day : days) {
            spend.put(day.getDate(), movementOf(day, spent, expected));
        }
        return spend;
    }

    /**
     * What one day moved by before its own corrections are counted, given {@link #perDay()} and the
     * history read from it: its transactions less what the corrections claiming them are worth, and
     * -- until the day is reviewed -- what days around that time of the month have historically
     * cost on top.
     *
     * <p>The one statement of that rule. The day list's last column is worked out by it and so is
     * every balance ({@link BalanceRecalculationService}), so the step from one day's balance to the
     * next is the figure the row itself names.
     *
     * <p>The forecast is <em>added</em> rather than standing in for the transactions: an unreviewed
     * day may already hold a large or unusual movement the average knows nothing about, and the
     * balance should show it the moment it is imported. The price is that a day whose every
     * transaction is in is counted at its spending plus a forecast until somebody ticks it -- which
     * is what the tick is for. A reviewed day moves by what was booked to it alone, even one still
     * flagged predicted.
     *
     * @param expected may be null only when {@code day} is reviewed
     */
    static long movementOf(DailyBalance day, Map<Long, Long> spent, ExpectedMovement expected) {
        long booked = spent.getOrDefault(day.getId(), 0L);
        return day.isReviewed() ? booked : booked + expected.on(day.getDate());
    }

    /** The figure for a single day -- the day panel and the review tick, which each hold just one. */
    long forDay(DailyBalance day) {
        return forDays(List.of(day)).getOrDefault(day.getDate(), 0L);
    }
}
