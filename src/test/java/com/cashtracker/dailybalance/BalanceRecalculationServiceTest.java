package com.cashtracker.dailybalance;

import com.cashtracker.correction.CorrectionRepository;
import com.cashtracker.transaction.DailyAmountSum;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * The recalculation reads the whole of {@code daily_balances} and two grouped totals, so the
 * repositories are stubbed from a little store the tests build up day by day rather than from a
 * database -- the same arrangement {@code BalancePredictionServiceTest} uses, and for the same
 * reason.
 *
 * <p>Every test opens with the day the walk builds on: the earliest one stored is never written,
 * nothing preceding it to work its figure out from. Most open with a {@link #reviewed} one, which
 * is what a real database starts with.
 *
 * <p>Most of these tests store no history at all, which makes what a <em>projected</em> day is
 * expected to cost nought: {@link ExpectedMovement} stops its walk at the first month with no row
 * on the centre date, so a store holding only a handful of days around the origin reports no
 * movement. That is deliberate -- it leaves the transactions and the corrections as the only thing
 * moving these balances, and makes the figures exact. The tests that are about the historical half
 * say so by storing weeks to sample.
 *
 * <p>Lenient stubbing: the tests that assert nothing is written never get as far as reading the
 * totals.
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class BalanceRecalculationServiceTest {

    @Mock
    private DailyBalanceRepository dailyBalanceRepository;

    @Mock
    private CorrectionRepository correctionRepository;

    @Mock
    private UnpairedSpendService unpairedSpend;

    private BalanceRecalculationService service;

    private final Map<LocalDate, DailyBalance> stored = new LinkedHashMap<>();
    /** What each day cost that no correction accounts for, keyed by the day's id. */
    private final Map<Long, Long> movements = new LinkedHashMap<>();
    /** What the corrections on each day add up to, keyed by the day's id. */
    private final Map<Long, Long> corrections = new LinkedHashMap<>();
    private long nextId = 1;

    @BeforeEach
    void setUp() {
        service = new BalanceRecalculationService(dailyBalanceRepository, correctionRepository, unpairedSpend);
        // Answered rather than returned: the store is filled by each test after this runs.
        when(dailyBalanceRepository.findAll()).thenAnswer(invocation -> new ArrayList<>(stored.values()));
        when(unpairedSpend.perDay()).thenReturn(movements);
        when(correctionRepository.sumAmountsPerDay()).thenAnswer(invocation -> corrections.entrySet().stream()
                .map(entry -> new DailyAmountSum(entry.getKey(), entry.getValue()))
                .toList());
    }

    @Test
    void rewritesEveryDayAfterTheEarliestOne() {
        reviewed(LocalDate.of(2026, 9, 17), 500_000);
        reviewed(LocalDate.of(2026, 9, 18), 0);
        settled(LocalDate.of(2026, 9, 19), 0);
        predicted(LocalDate.of(2026, 9, 20), 0);

        assertThat(service.recalculate()).isEqualTo(3);
        assertThat(written()).extracting(DailyBalance::getDate).containsExactly(
                LocalDate.of(2026, 9, 18), LocalDate.of(2026, 9, 19), LocalDate.of(2026, 9, 20));
    }

    /**
     * The tick pins nothing: a reviewed day's figure is the day before's plus what was booked to
     * it, like any other, so an edit made before it reaches it and every day after it.
     */
    @Test
    void worksAReviewedDayOutLikeAnyOtherAndCarriesOnThroughIt() {
        reviewed(LocalDate.of(2026, 9, 17), 500_000);
        spentOn(settled(LocalDate.of(2026, 9, 18), 0), -3_000);
        DailyBalance checked = reviewed(LocalDate.of(2026, 9, 19), 111_111);
        spentOn(checked, -2_000);
        spentOn(settled(LocalDate.of(2026, 9, 20), 0), -1_000);

        service.recalculate();

        assertThat(balanceOn(LocalDate.of(2026, 9, 18))).isEqualTo(497_000);
        assertThat(balanceOn(LocalDate.of(2026, 9, 19))).isEqualTo(495_000);
        assertThat(balanceOn(LocalDate.of(2026, 9, 20))).isEqualTo(494_000);
    }

    /**
     * A reviewed day moves by what was booked to it, never by a projection -- even one still
     * carrying the predicted flag, which history would otherwise say something about here.
     */
    @Test
    void movesAReviewedDayByItsTransactionsEvenWhenItIsStillMarkedPredicted() {
        for (int monthsBack = 1; monthsBack <= ExpectedMovement.SAMPLES; monthsBack++) {
            reviewedWeekAround(LocalDate.of(2026, 9, 18).minusMonths(monthsBack), -70_000);
        }
        DailyBalance before = reviewed(LocalDate.of(2026, 9, 17), 500_000);
        DailyBalance checked = store(new DailyBalance(LocalDate.of(2026, 9, 18), 0, false, true, true));
        spentOn(checked, -3_000);

        service.recalculate();

        assertThat(checked.getBalance()).isEqualTo(before.getBalance() - 3_000);
    }

    /**
     * A settled day nobody has checked moves by what the bank booked to it <em>and</em> what days
     * like it have historically cost: until the tick, what was booked may be only part of the day.
     */
    @Test
    void movesAnUnreviewedSettledDayByItsTransactionsAndTheForecast() {
        // Six sample weeks of -70 000 on the centre date: history says -10 000 a day.
        for (int monthsBack = 1; monthsBack <= ExpectedMovement.SAMPLES; monthsBack++) {
            reviewedWeekAround(LocalDate.of(2026, 9, 18).minusMonths(monthsBack), -70_000);
        }
        DailyBalance before = reviewed(LocalDate.of(2026, 9, 17), 500_000);
        spentOn(settled(LocalDate.of(2026, 9, 18), 0), -3_000);

        service.recalculate();

        assertThat(balanceOn(LocalDate.of(2026, 9, 18))).isEqualTo(before.getBalance() - 13_000);
    }

    /** The tick takes the forecast away: the same day, reviewed, moves by its transactions alone. */
    @Test
    void dropsTheForecastOnceTheDayIsReviewed() {
        for (int monthsBack = 1; monthsBack <= ExpectedMovement.SAMPLES; monthsBack++) {
            reviewedWeekAround(LocalDate.of(2026, 9, 18).minusMonths(monthsBack), -70_000);
        }
        DailyBalance before = reviewed(LocalDate.of(2026, 9, 17), 500_000);
        spentOn(reviewed(LocalDate.of(2026, 9, 18), 0), -3_000);

        service.recalculate();

        assertThat(balanceOn(LocalDate.of(2026, 9, 18))).isEqualTo(before.getBalance() - 3_000);
    }

    /** A projected day has no transactions, so history is all there is to go on. */
    @Test
    void movesAProjectedDayByWhatHistorySaysItWillCost() {
        // Six reviewed sample weeks, one per month back from 2026-09-18. Each centre date carries a
        // single -7 000, so every week rates at -1 000 a day, and so does their average.
        for (int monthsBack = 1; monthsBack <= ExpectedMovement.SAMPLES; monthsBack++) {
            reviewedWeekAround(LocalDate.of(2026, 9, 18).minusMonths(monthsBack), -7_000);
        }
        DailyBalance before = reviewed(LocalDate.of(2026, 9, 17), 500_000);
        correctionsOn(predicted(LocalDate.of(2026, 9, 18), 0), -20_000);

        service.recalculate();

        assertThat(balanceOn(LocalDate.of(2026, 9, 18))).isEqualTo(before.getBalance() - 21_000);
    }

    /** The balance stays a running total on projected days as it is on settled ones. */
    @Test
    void addsTheCorrectionsStandingOnADayToTheBalanceOfTheDayBefore() {
        reviewed(LocalDate.of(2026, 9, 17), 500_000);
        correctionsOn(predicted(LocalDate.of(2026, 9, 18), 0), -20_000);
        correctionsOn(predicted(LocalDate.of(2026, 9, 19), 0), 350_000);
        predicted(LocalDate.of(2026, 9, 20), 0);

        service.recalculate();

        assertThat(balanceOn(LocalDate.of(2026, 9, 18))).isEqualTo(480_000);
        assertThat(balanceOn(LocalDate.of(2026, 9, 19))).isEqualTo(830_000);
        assertThat(balanceOn(LocalDate.of(2026, 9, 20))).isEqualTo(830_000);
    }

    /** A correction claiming nothing is an adjustment of its own, and moves the day like one. */
    @Test
    void addsACorrectionClaimingNothingToASettledDaysTransactions() {
        reviewed(LocalDate.of(2026, 9, 17), 500_000);
        DailyBalance day = settled(LocalDate.of(2026, 9, 18), 0);
        spentOn(day, -3_000);
        correctionsOn(day, -500);

        service.recalculate();

        assertThat(balanceOn(LocalDate.of(2026, 9, 18))).isEqualTo(496_500);
    }

    /**
     * A paired correction only re-files money the day's transactions already account for, so it
     * must not move the balance a second time. What keeps it from doing so is the first half of the
     * movement being the figure a correction has <em>already</em> been taken off
     * ({@link UnpairedSpendService}), which adding it back on restores rather than doubles.
     */
    @Test
    void countsATransactionOnceThoughACorrectionClaimsIt() {
        reviewed(LocalDate.of(2026, 9, 17), 500_000);
        DailyBalance day = settled(LocalDate.of(2026, 9, 18), 0);
        // A transaction of -3 000 claimed in full: what no correction accounts for is nought.
        spentOn(day, 0);
        correctionsOn(day, -3_000);

        service.recalculate();

        assertThat(balanceOn(LocalDate.of(2026, 9, 18))).isEqualTo(497_000);
    }

    /** Somebody's own figure for a day still to come, which shifts everything following it. */
    @Test
    void readsADayWhoseBalanceWasSetByHandAndBuildsOnIt() {
        reviewed(LocalDate.of(2026, 9, 17), 500_000);
        DailyBalance byHand = store(new DailyBalance(LocalDate.of(2026, 9, 18), 900_000, true, true, false));
        correctionsOn(byHand, -20_000);
        correctionsOn(predicted(LocalDate.of(2026, 9, 19), 0), -5_000);

        service.recalculate();

        assertThat(byHand.getBalance()).isEqualTo(900_000);
        assertThat(written()).doesNotContain(byHand);
        assertThat(balanceOn(LocalDate.of(2026, 9, 19))).isEqualTo(895_000);
    }

    /**
     * Nothing precedes the earliest day stored, so there is no figure to build its own on -- what
     * the account opened at is not in the database. It stands as it is, and the walk begins after
     * it.
     */
    @Test
    void leavesTheEarliestStoredDayStandingWhenNothingPrecedesIt() {
        DailyBalance earliest = settled(LocalDate.of(2026, 9, 17), 500_000);
        spentOn(earliest, -99_000);
        spentOn(settled(LocalDate.of(2026, 9, 18), 0), -3_000);

        service.recalculate();

        assertThat(earliest.getBalance()).isEqualTo(500_000);
        assertThat(written()).doesNotContain(earliest);
        assertThat(balanceOn(LocalDate.of(2026, 9, 18))).isEqualTo(497_000);
    }

    /**
     * No buffer here, unlike a projection run. What the buffer protects is a hand-entered
     * correction from being deleted, and those are entered on the days just ahead -- so a
     * recalculation that stopped short of them would be one that never counted them.
     */
    @Test
    void rewritesTheDaysJustAheadRatherThanLeavingThemAlone() {
        reviewed(LocalDate.of(2026, 9, 17), 500_000);
        correctionsOn(predicted(LocalDate.of(2026, 9, 18), 0), -20_000);

        service.recalculate();

        assertThat(balanceOn(LocalDate.of(2026, 9, 18))).isEqualTo(480_000);
    }

    /** Only the days whose figure moved: most edits shift a handful and leave the rest as they were. */
    @Test
    void savesOnlyTheDaysWhoseBalanceChanged() {
        reviewed(LocalDate.of(2026, 9, 17), 500_000);
        predicted(LocalDate.of(2026, 9, 18), 500_000);
        correctionsOn(predicted(LocalDate.of(2026, 9, 19), 500_000), -20_000);
        predicted(LocalDate.of(2026, 9, 20), 480_000);

        assertThat(service.recalculate()).isEqualTo(1);
        assertThat(written()).extracting(DailyBalance::getDate)
                .containsExactly(LocalDate.of(2026, 9, 19));
    }

    /** The earliest day is never written, so a store of one day has nothing to work out. */
    @Test
    void writesNothingWhenOnlyOneDayIsStored() {
        reviewed(LocalDate.of(2026, 9, 17), 200);

        assertThat(service.recalculate()).isZero();
        verify(dailyBalanceRepository, never()).saveAll(any());
    }

    @Test
    void writesNothingWhenNoDayIsStoredAtAll() {
        assertThat(service.recalculate()).isZero();
        verify(dailyBalanceRepository, never()).saveAll(any());
    }

    /**
     * What the caller has just written is part of what this reads: a correction saved a moment ago
     * is still only in the persistence context, and the totals below are queries against tables it
     * has not reached yet.
     */
    @Test
    void flushesTheCallersWriteBeforeReadingTheDaysBack() {
        reviewed(LocalDate.of(2026, 9, 17), 500_000);
        predicted(LocalDate.of(2026, 9, 18), 0);

        service.recalculate();

        InOrder order = inOrder(correctionRepository, dailyBalanceRepository);
        order.verify(correctionRepository).flush();
        order.verify(dailyBalanceRepository).findAll();
    }

    /** Days the grouped totals say nothing about moved by nothing. */
    @Test
    void readsADayMissingFromTheTotalsAsHavingMovedByNothing() {
        reviewed(LocalDate.of(2026, 9, 17), 500_000);
        settled(LocalDate.of(2026, 9, 18), 123);

        service.recalculate();

        assertThat(balanceOn(LocalDate.of(2026, 9, 18))).isEqualTo(500_000);
    }

    private List<DailyBalance> written() {
        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<DailyBalance>> captor = ArgumentCaptor.forClass(List.class);
        verify(dailyBalanceRepository).saveAll(captor.capture());
        return captor.getValue();
    }

    private long balanceOn(LocalDate date) {
        return written().stream()
                .filter(day -> day.getDate().equals(date))
                .findFirst()
                .orElseThrow(() -> new AssertionError("nothing was written for " + date))
                .getBalance();
    }

    /** A reviewed seven-day window centred on {@code centre}, with {@code amount} on the centre. */
    private void reviewedWeekAround(LocalDate centre, long amount) {
        for (int offset = -ExpectedMovement.WINDOW_RADIUS;
                offset <= ExpectedMovement.WINDOW_RADIUS;
                offset++) {
            reviewed(centre.plusDays(offset), 0);
        }
        spentOn(stored.get(centre), amount);
    }

    /** What the day cost that no correction accounts for -- its transactions, on a settled day. */
    private void spentOn(DailyBalance day, long amount) {
        movements.put(day.getId(), amount);
    }

    private void correctionsOn(DailyBalance day, long amount) {
        corrections.put(day.getId(), amount);
    }

    /** A day somebody has gone over: it takes no edit, but its figure is worked out like any other. */
    private DailyBalance reviewed(LocalDate date, long balance) {
        return store(new DailyBalance(date, balance, false, false, true));
    }

    /** An account of what happened that nobody has checked yet -- what an import leaves behind. */
    private DailyBalance settled(LocalDate date, long balance) {
        return store(new DailyBalance(date, balance, false, false, false));
    }

    private DailyBalance predicted(LocalDate date, long balance) {
        return store(new DailyBalance(date, balance, false, true, false));
    }

    private DailyBalance store(DailyBalance day) {
        ReflectionTestUtils.setField(day, "id", nextId++);
        stored.put(day.getDate(), day);
        return day;
    }
}
