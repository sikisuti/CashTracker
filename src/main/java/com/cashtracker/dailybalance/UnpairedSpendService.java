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
 * <p>A <b>predicted</b> day has no transactions to add up, so it gets {@link ExpectedMovement}
 * instead: the average of what the same date in the months before cost, by the reading above. The
 * column therefore reads down the list as one thing -- what a day cost, then what a day is expected
 * to cost.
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
     * <p>The whole of {@code daily_balances} is read only when some day asked about is predicted --
     * a projected figure is built from the months before it, a measured one from the day's own
     * rows.
     */
    Map<LocalDate, Long> forDays(Collection<DailyBalance> days) {
        if (days.isEmpty()) {
            return Map.of();
        }

        Map<Long, Long> spent = perDay();
        Map<LocalDate, Long> spend = new HashMap<>();
        for (DailyBalance day : days) {
            if (!day.isPredicted()) {
                spend.put(day.getDate(), spent.getOrDefault(day.getId(), 0L));
            }
        }

        List<DailyBalance> predicted = days.stream().filter(DailyBalance::isPredicted).toList();
        if (!predicted.isEmpty()) {
            NavigableMap<LocalDate, DailyBalance> stored = new TreeMap<>();
            dailyBalanceRepository.findAll().forEach(day -> stored.put(day.getDate(), day));

            ExpectedMovement expected = ExpectedMovement.over(stored, spent);
            for (DailyBalance day : predicted) {
                spend.put(day.getDate(), expected.on(day.getDate()));
            }
        }

        return spend;
    }

    /** The figure for a single day -- the day panel and the review tick, which each hold just one. */
    long forDay(DailyBalance day) {
        return forDays(List.of(day)).getOrDefault(day.getDate(), 0L);
    }
}
