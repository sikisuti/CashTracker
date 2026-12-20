package com.cashtracker.prediction;

import com.cashtracker.category.Category;
import com.cashtracker.category.CategoryRepository;
import com.cashtracker.correction.Correction;
import com.cashtracker.correction.CorrectionRepository;
import com.cashtracker.dailybalance.DailyBalance;
import com.cashtracker.dailybalance.DailyBalanceRepository;
import com.cashtracker.dailybalance.ExpectedMovement;
import com.cashtracker.dailybalance.UnpairedSpendService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.InputStream;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;
import java.util.Set;
import java.util.TreeMap;

/**
 * Projects the balance of every day from the first predicted one to a year out, leaving a buffer of
 * the next {@value #BUFFER_MONTHS} months alone.
 *
 * <p>A projected day moves by two things added together. The first is what days around that time of
 * the month have historically cost -- the everyday spending nobody plans. The second is the
 * recurring corrections the predictions file describes: the salary, the loan instalments, the
 * utility bills, the insurance that falls due once a year. Each projected day's balance is the day
 * before's plus both.
 *
 * <p>The two halves do not overlap, and the reason is worth stating. The historical figure is taken
 * over what <em>no correction accounts for</em> (see {@link UnpairedSpendService}), and a
 * recurring, planned movement is exactly the kind that gets a correction written against it when it
 * lands. So what the average measures is the unplanned remainder, and the file supplies the planned
 * part on top -- rather than both counting the same salary twice.
 *
 * <h2>The historical figure</h2>
 *
 * <p>{@link ExpectedMovement} works it out -- up to {@value ExpectedMovement#SAMPLES} weekly samples
 * taken from the same date in the months before, averaged. It lives in {@code dailybalance} because
 * the day list asks it too: the column that shows a settled day what it actually cost shows a
 * predicted day this.
 */
@Service
public class BalancePredictionService {

    /**
     * How far ahead the projection starts. A run leaves everything before the first day of the
     * month this many on from today exactly as it found it, so there is always a settled month or
     * more of forecast in front of the user that a run cannot move under them -- the days they are
     * about to live through, and the ones a correction may already have been dragged onto by hand.
     */
    static final int BUFFER_MONTHS = 2;

    private static final Logger log = LoggerFactory.getLogger(BalancePredictionService.class);

    private final DailyBalanceRepository dailyBalanceRepository;
    private final UnpairedSpendService unpairedSpend;
    private final CorrectionRepository correctionRepository;
    private final CategoryRepository categoryRepository;
    private final CorrectionDefinitionParser parser;

    public BalancePredictionService(DailyBalanceRepository dailyBalanceRepository,
            UnpairedSpendService unpairedSpend, CorrectionRepository correctionRepository,
            CategoryRepository categoryRepository, CorrectionDefinitionParser parser) {
        this.dailyBalanceRepository = dailyBalanceRepository;
        this.unpairedSpend = unpairedSpend;
        this.correctionRepository = correctionRepository;
        this.categoryRepository = categoryRepository;
        this.parser = parser;
    }

    /** Reads a predictions file and projects forward from today, saying what it wrote. */
    @Transactional
    public BalancePredictionResult fillPredictedDays(InputStream predictionsFile) {
        return fillPredictedDays(LocalDate.now(), parser.parse(predictionsFile));
    }

    /**
     * Projects every day from the first predicted one to the end of the month a year after
     * {@code today}, and says what it wrote.
     *
     * <p>Days inside that range the database holds no row for are created -- predicted, unreviewed,
     * and carrying the projection forward. A projection that stopped at the last stored day would
     * reach only the days somebody had already made a row for, which for a year ahead is none of
     * them.
     *
     * <p>Two kinds of day inside the range are read rather than written, and get no corrections
     * either. One that is not predicted is an account of what actually happened and not ours to
     * overwrite; one whose balance was set by hand is somebody's own figure for a day still to come.
     * Either way the balance found there is what the days after it build on, so a manually set
     * figure shifts the whole projection following it rather than being averaged away.
     *
     * <p>Nothing before the first day of the month {@value #BUFFER_MONTHS} months on from
     * {@code today} is touched, however early the first predicted day is. That leaves a month or
     * more of forecast standing in front of the user that no run can move under them -- the days
     * they are about to live through -- and it is what makes rewriting the rest safe.
     *
     * <p>Every day the run does rewrite is rebuilt whole: its corrections are cleared first, all of
     * them, and written again from the file. So running it twice over the same file leaves the same
     * corrections rather than two of each, and a forecast some earlier tool left on a day out there
     * does not sit alongside this one's. Anything entered by hand is protected by the buffer rather
     * than by being recognised, so a correction meant to survive belongs inside it.
     *
     * <p>Takes the date and the parsed definitions rather than reading the clock and a file, so it
     * can be tested. The public overload is what the controller calls, and is what holds the
     * transaction -- this one is called from inside the bean and so is never proxied.
     */
    BalancePredictionResult fillPredictedDays(LocalDate today, List<CorrectionDefinition> definitions) {
        LocalDate horizon = today.plusYears(1).with(TemporalAdjusters.lastDayOfMonth());
        LocalDate buffered = YearMonth.from(today).plusMonths(BUFFER_MONTHS).atDay(1);

        NavigableMap<LocalDate, DailyBalance> days = new TreeMap<>();
        dailyBalanceRepository.findAll().forEach(day -> days.put(day.getDate(), day));
        if (days.isEmpty()) {
            log.info("No daily balances stored, nothing to project");
            return new BalancePredictionResult(0, 0);
        }

        LocalDate firstPredicted = firstPredictedDay(days);
        LocalDate origin = firstPredicted.isBefore(buffered) ? buffered : firstPredicted;
        if (origin.isAfter(horizon)) {
            log.info("Projection would start at {}, past the horizon {}; nothing to project", origin, horizon);
            return new BalancePredictionResult(0, 0);
        }

        int cleared = clearCorrectionsOn(rewritable(days, origin, horizon));

        // Built over `days` itself, which the walk below adds to as it goes: a day this run creates
        // is one a later day's samples find, unreviewed and so never sampled, rather than the gap in
        // the record that would cut a walk short.
        ExpectedMovement expected = ExpectedMovement.over(days, unpairedSpend.perDay());
        Map<LocalDate, List<CorrectionDefinition>> recurring = expand(definitions, origin, horizon);
        Map<String, Category> categories = categoriesFor(definitions);

        Map.Entry<LocalDate, DailyBalance> dayBefore = days.lowerEntry(origin);
        long balance = dayBefore == null ? 0 : dayBefore.getValue().getBalance();

        List<DailyBalance> written = new ArrayList<>();
        List<Correction> corrections = new ArrayList<>();
        for (LocalDate date = origin; !date.isAfter(horizon); date = date.plusDays(1)) {
            DailyBalance day = days.get(date);

            if (day == null) {
                day = new DailyBalance(date, balance, false, true, false);
                days.put(date, day);
            } else if (!day.isPredicted() || day.isBalanceSetManually()) {
                balance = day.getBalance();
                continue;
            }

            balance += expected.on(date);
            for (CorrectionDefinition definition : recurring.getOrDefault(date, List.of())) {
                balance += definition.amount();
                corrections.add(new Correction(day, categories.get(definition.category()),
                        definition.comment(), definition.amount(), false, Set.of(), true));
            }

            day.setBalance(balance);
            written.add(day);
        }

        dailyBalanceRepository.saveAll(written);
        // After the days: a correction hangs off one, and the ones just created have no id until
        // their day is stored.
        correctionRepository.saveAll(corrections);

        log.info("Projected {} day(s) from {} to {}, placing {} correction(s) and clearing {}",
                written.size(), origin, horizon, corrections.size(), cleared);
        return new BalancePredictionResult(written.size(), corrections.size());
    }

    /**
     * The stored days this run is going to rewrite: the predicted ones inside the range, less any
     * whose balance was set by hand. Worked out before the walk so their corrections can be cleared
     * first; the walk's own test for a day it writes is the same one.
     */
    private static List<DailyBalance> rewritable(
            NavigableMap<LocalDate, DailyBalance> days, LocalDate origin, LocalDate horizon) {
        return days.subMap(origin, true, horizon, true).values().stream()
                .filter(day -> day.isPredicted() && !day.isBalanceSetManually())
                .toList();
    }

    /**
     * Empties those days of corrections, and says how many went.
     *
     * <p>Every correction on them, not only the ones an earlier run wrote. A day the projection
     * rebuilds is rebuilt whole: its balance is worked out again from nothing, and a correction
     * left hanging off it would be counted by neither the figure shown nor the file that is now the
     * account of what recurs. What protects anything entered by hand is the buffer -- days nearer
     * than {@value #BUFFER_MONTHS} months are not rewritten, so nothing on them is touched.
     */
    private int clearCorrectionsOn(List<DailyBalance> days) {
        if (days.isEmpty()) {
            return 0;
        }

        List<Correction> stale = correctionRepository.findByDailyBalanceIdIn(
                days.stream().map(DailyBalance::getId).toList());
        if (stale.isEmpty()) {
            return 0;
        }

        correctionRepository.deleteAll(stale);
        // Before the new ones go in, so the two are never both in the session at once.
        correctionRepository.flush();
        return stale.size();
    }

    /**
     * Which definitions are placed on which day of the projected range, in the order the file lists
     * them -- so a day's corrections read down the panel the way its lines read down the file. Never
     * on a weekend: one falling due then is placed on the Friday before
     * ({@link CorrectionDefinition#placementsBetween}).
     */
    private static Map<LocalDate, List<CorrectionDefinition>> expand(
            List<CorrectionDefinition> definitions, LocalDate origin, LocalDate horizon) {
        Map<LocalDate, List<CorrectionDefinition>> byDate = new HashMap<>();
        for (CorrectionDefinition definition : definitions) {
            for (LocalDate date : definition.placementsBetween(origin, horizon)) {
                byDate.computeIfAbsent(date, ignored -> new ArrayList<>()).add(definition);
            }
        }
        return byDate;
    }

    /**
     * The categories the file names, creating the ones the database has not got. Looked up once per
     * distinct name rather than once per correction: a year of a weekly line is fifty-two rows of
     * the same category.
     */
    private Map<String, Category> categoriesFor(List<CorrectionDefinition> definitions) {
        Map<String, Category> categories = new LinkedHashMap<>();
        for (CorrectionDefinition definition : definitions) {
            categories.computeIfAbsent(definition.category(), name -> categoryRepository.findByName(name)
                    .orElseGet(() -> categoryRepository.save(new Category(name))));
        }
        return categories;
    }

    /**
     * Where the projection starts: the earliest day still marked predicted. A database with no such
     * day -- what a fresh import leaves behind, every day in it being an account of something that
     * happened -- starts at the day after the last one stored, that being the first day there is
     * nothing known about.
     */
    private LocalDate firstPredictedDay(NavigableMap<LocalDate, DailyBalance> days) {
        return days.values().stream()
                .filter(DailyBalance::isPredicted)
                .map(DailyBalance::getDate)
                .findFirst()
                .orElseGet(() -> days.lastKey().plusDays(1));
    }
}
