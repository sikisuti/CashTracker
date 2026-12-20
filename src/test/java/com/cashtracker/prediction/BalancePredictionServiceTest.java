package com.cashtracker.prediction;

import com.cashtracker.category.Category;
import com.cashtracker.category.CategoryRepository;
import com.cashtracker.correction.Correction;
import com.cashtracker.correction.CorrectionRepository;
import com.cashtracker.dailybalance.DailyBalance;
import com.cashtracker.dailybalance.DailyBalanceRepository;
import com.cashtracker.dailybalance.ExpectedMovement;
import com.cashtracker.dailybalance.UnpairedSpendService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * The projection reads the whole of {@code daily_balances} and one grouped total per day, so the
 * repositories are stubbed from a little store the tests build up day by day rather than from a
 * database. Lenient stubbing: the tests that assert nothing is written never get as far as reading
 * the movements.
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class BalancePredictionServiceTest {

    /**
     * Deliberately well before the days these tests project. The horizon it makes is 2027-06-30 --
     * the end of the month a year on -- and the buffer it makes reaches only to 2026-08-01, so a
     * projection starting in September starts where its first predicted day is. The buffer has
     * tests of its own further down, which pick a date that makes it bind.
     */
    private static final LocalDate TODAY = LocalDate.of(2026, 6, 15);

    /** What {@link #TODAY} makes of the horizon and the buffer's first day. */
    private static final LocalDate HORIZON = LocalDate.of(2027, 6, 30);

    /**
     * The rate {@link #reviewedAugust()} gives a day whose sample window falls wholly inside the
     * month -- seven days at -1 000 each, over seven days. A window centred near either end of
     * August reaches into a month with no rows at all and rates lower, which is why the tests below
     * sample the 10th.
     */
    private static final long AUGUST_RATE = -1_000;

    /** The sample window's width, for tests that work a rate out in the open. */
    private static final int WINDOW = ExpectedMovement.WINDOW_DAYS;

    @Mock
    private DailyBalanceRepository dailyBalanceRepository;

    @Mock
    private UnpairedSpendService unpairedSpend;

    @Mock
    private CorrectionRepository correctionRepository;

    @Mock
    private CategoryRepository categoryRepository;

    @Mock
    private CorrectionDefinitionParser parser;

    private BalancePredictionService service;

    private final Map<LocalDate, DailyBalance> stored = new LinkedHashMap<>();
    /** What each day cost that no correction accounts for, keyed by the day's id. */
    private final Map<Long, Long> movements = new LinkedHashMap<>();
    private long nextId = 1;

    @BeforeEach
    void setUp() {
        service = new BalancePredictionService(dailyBalanceRepository, unpairedSpend,
                correctionRepository, categoryRepository, parser);
        // Answered rather than returned: the store is filled by each test after this runs.
        when(dailyBalanceRepository.findAll()).thenAnswer(invocation -> new ArrayList<>(stored.values()));
        when(unpairedSpend.perDay()).thenReturn(movements);
        when(correctionRepository.findByDailyBalanceIdIn(anyCollection())).thenReturn(List.of());
        when(categoryRepository.findByName(anyString()))
                .thenAnswer(invocation -> Optional.of(new Category(invocation.getArgument(0))));
    }

    @Test
    void projectsFromTheFirstPredictedDayToTheEndOfTheMonthAYearOut() {
        reviewedAugust();
        predicted(LocalDate.of(2026, 9, 1), 0);

        service.fillPredictedDays(TODAY, List.of());

        assertThat(written()).extracting(DailyBalance::getDate)
                .startsWith(LocalDate.of(2026, 9, 1))
                .endsWith(HORIZON)
                .hasSize(303);
    }

    @Test
    void createsTheDaysTheHorizonCoversThatAreNotStoredYet() {
        reviewedAugust();
        predicted(LocalDate.of(2026, 9, 1), 0);

        service.fillPredictedDays(TODAY, List.of());

        assertThat(written())
                .filteredOn(day -> day.getDate().isAfter(LocalDate.of(2026, 9, 1)))
                .isNotEmpty()
                .allSatisfy(day -> {
                    assertThat(day.isPredicted()).isTrue();
                    assertThat(day.isReviewed()).isFalse();
                    assertThat(day.isBalanceSetManually()).isFalse();
                });
    }

    @Test
    void carriesTheBalanceForwardByTheAverageOfSixMonthlyWeeklyRates() {
        // Six reviewed sample weeks, one per month back from 2026-09-05. Each centre date carries a
        // single 7 000, so every week rates at 7 000 / 7 = 1 000 a day, and so does their average.
        for (int monthsBack = 1; monthsBack <= ExpectedMovement.SAMPLES; monthsBack++) {
            reviewedWeekAround(LocalDate.of(2026, 9, 5).minusMonths(monthsBack), 7_000);
        }
        DailyBalance dayBefore = settled(LocalDate.of(2026, 9, 4), 500_000);
        predicted(LocalDate.of(2026, 9, 5), 0);

        service.fillPredictedDays(TODAY, List.of());

        assertThat(dayBefore.getBalance()).isEqualTo(500_000);
        assertThat(balanceOn(LocalDate.of(2026, 9, 5))).isEqualTo(501_000);
    }

    @Test
    void skipsASampleWeekWhoseLastDayIsNotReviewed() {
        // The week a month back is worth 70 000 but its last day is unreviewed; the one two months
        // back is worth 7 000 and reviewed. Only the second may be sampled, so the rate is 1 000.
        reviewedWeekAround(LocalDate.of(2026, 8, 5), 70_000);
        stored.get(LocalDate.of(2026, 8, 8)).setReviewed(false);
        reviewedWeekAround(LocalDate.of(2026, 7, 5), 7_000);
        settled(LocalDate.of(2026, 9, 4), 500_000);
        predicted(LocalDate.of(2026, 9, 5), 0);

        service.fillPredictedDays(TODAY, List.of());

        assertThat(balanceOn(LocalDate.of(2026, 9, 5))).isEqualTo(501_000);
    }

    @Test
    void stopsWalkingBackAtTheFirstMonthWithNoRowOnItsCentreDate() {
        // Only the centre date one month back exists, so the walk takes that week and stops. It is
        // worth -14 000, which is -2 000 a day.
        reviewedWeekAround(LocalDate.of(2026, 8, 5), -14_000);
        settled(LocalDate.of(2026, 9, 4), 500_000);
        predicted(LocalDate.of(2026, 9, 5), 0);

        service.fillPredictedDays(TODAY, List.of());

        assertThat(balanceOn(LocalDate.of(2026, 9, 5))).isEqualTo(498_000);
    }

    @Test
    void countsEverySampleBackFromTheDayAskedAboutSoAShortMonthDoesNotCostTheWalkTheDate() {
        // From the 31st the first centre clamps to 2026-09-30, September being a day short, and the
        // second has to come back to 2026-08-31 rather than carry the 30th on for the rest of the
        // walk. These are the two weeks a centre of the 31st reads; July holds no row either way,
        // so the walk stops there.
        reviewedWeekAround(LocalDate.of(2026, 9, 30), -7_000);
        reviewedWeekAround(LocalDate.of(2026, 8, 31), 0);
        // The last day of the August window -- outside the one a walk slipped to the 30th would read.
        movements.put(stored.get(LocalDate.of(2026, 9, 3)).getId(), -21_000L);
        settled(LocalDate.of(2026, 10, 30), 500_000);
        predicted(LocalDate.of(2026, 10, 31), 0);

        service.fillPredictedDays(TODAY, List.of());

        // -7 000 and -21 000 over seven days each, averaged: (-1 000 + -3 000) / 2.
        assertThat(balanceOn(LocalDate.of(2026, 10, 31))).isEqualTo(498_000);
    }

    @Test
    void dividesASampleWeekBySevenDaysAndNotByTheDaysStored() {
        // Four of the seven days exist, worth -14 000 between them. Over seven days that is -2 000
        // a day, not the -3 500 that dividing by the four stored would give.
        for (LocalDate date : List.of(
                LocalDate.of(2026, 8, 2),
                LocalDate.of(2026, 8, 5),
                LocalDate.of(2026, 8, 7),
                LocalDate.of(2026, 8, 8))) {
            settled(date, 0).setReviewed(true);
        }
        movements.put(stored.get(LocalDate.of(2026, 8, 5)).getId(), -14_000L);
        settled(LocalDate.of(2026, 9, 4), 500_000);
        predicted(LocalDate.of(2026, 9, 5), 0);

        service.fillPredictedDays(TODAY, List.of());

        assertThat(balanceOn(LocalDate.of(2026, 9, 5))).isEqualTo(498_000);
    }

    @Test
    void roundsAWeeksRateToTheNearestForintRatherThanTruncatingIt() {
        // One sample week worth -10 000, which is -1 428.57 a day. The nearest forint is -1 429;
        // integer division would call it -1 428 and lose most of a forint every projected day.
        reviewedWeekAround(LocalDate.of(2026, 8, 5), -10_000);
        settled(LocalDate.of(2026, 9, 4), 500_000);
        predicted(LocalDate.of(2026, 9, 5), 0);

        service.fillPredictedDays(TODAY, List.of());

        assertThat(balanceOn(LocalDate.of(2026, 9, 5))).isEqualTo(498_571);
    }

    @Test
    void roundsAWeekOfIncomeToTheNearestForintToo() {
        // The mirror of the test above: +10 000 over the week is +1 428.57 a day, and rounds up to
        // +1 429 rather than being cut back to +1 428.
        reviewedWeekAround(LocalDate.of(2026, 8, 5), 10_000);
        settled(LocalDate.of(2026, 9, 4), 500_000);
        predicted(LocalDate.of(2026, 9, 5), 0);

        service.fillPredictedDays(TODAY, List.of());

        assertThat(balanceOn(LocalDate.of(2026, 9, 5))).isEqualTo(501_429);
    }

    @Test
    void projectsNoMovementWhenNoSampleWeekQualifies() {
        settled(LocalDate.of(2026, 9, 4), 500_000);
        predicted(LocalDate.of(2026, 9, 5), 123_456);

        service.fillPredictedDays(TODAY, List.of());

        assertThat(balanceOn(LocalDate.of(2026, 9, 5))).isEqualTo(500_000);
    }

    @Test
    void leavesASettledDayInsideTheRangeAloneAndBuildsOnItsBalance() {
        reviewedAugust();
        predicted(LocalDate.of(2026, 9, 5), 0);
        DailyBalance settledAhead = settled(LocalDate.of(2026, 9, 6), 900_000);

        service.fillPredictedDays(TODAY, List.of());

        assertThat(written()).doesNotContain(settledAhead);
        assertThat(settledAhead.getBalance()).isEqualTo(900_000);
        assertThat(balanceOn(LocalDate.of(2026, 9, 7))).isEqualTo(899_000);
    }

    @Test
    void leavesAManuallySetPredictedDayAloneAndBuildsOnItsBalance() {
        reviewedAugust();
        predicted(LocalDate.of(2026, 9, 5), 0);
        DailyBalance manual = store(new DailyBalance(LocalDate.of(2026, 9, 6), 900_000, true, true, false));

        service.fillPredictedDays(TODAY, List.of());

        assertThat(written()).doesNotContain(manual);
        assertThat(manual.getBalance()).isEqualTo(900_000);
        assertThat(balanceOn(LocalDate.of(2026, 9, 7))).isEqualTo(899_000);
    }

    @Test
    void startsAtTheDayAfterTheLastStoredOneWhenNoDayIsPredicted() {
        reviewedAugust();
        settled(LocalDate.of(2026, 9, 5), 500_000);

        service.fillPredictedDays(TODAY, List.of());

        assertThat(written()).first()
                .extracting(DailyBalance::getDate)
                .isEqualTo(LocalDate.of(2026, 9, 6));
        assertThat(balanceOn(LocalDate.of(2026, 9, 6))).isEqualTo(499_000);
    }

    @Test
    void writesNothingWhenNoDayIsStoredAtAll() {
        assertThat(service.fillPredictedDays(TODAY, List.of()).days()).isZero();
    }

    @Test
    void writesNothingWhenTheFirstPredictedDayIsPastTheHorizon() {
        settled(LocalDate.of(2026, 9, 5), 500_000);
        predicted(LocalDate.of(2027, 7, 1), 500_000);

        assertThat(service.fillPredictedDays(TODAY, List.of()).days()).isZero();
    }

    // ---------------------------------------------------------------- recurring corrections

    /** A monthly line, in the shape the predictions file writes one. */
    private static CorrectionDefinition monthly(String category, String comment, int day, long amount) {
        return new CorrectionDefinition(category, comment, null, null, day, null, amount, null, null);
    }

    @Test
    void placesAMonthlyCorrectionOnThatDayOfEveryProjectedMonth() {
        reviewedAugust();
        predicted(LocalDate.of(2026, 9, 1), 0);

        service.fillPredictedDays(TODAY, List.of(monthly("Siki bér", "Siki bér", 10, 1_078_446)));

        assertThat(placed()).extracting(correction -> correction.getDailyBalance().getDate())
                // 2026-10-10 is a Saturday, so October's goes out on the Friday before.
                .startsWith(LocalDate.of(2026, 9, 10), LocalDate.of(2026, 10, 9))
                .endsWith(LocalDate.of(2027, 6, 10))
                .hasSize(10);
    }

    @Test
    void filesEachCorrectionUnderItsCategoryAndSubCategory() {
        reviewedAugust();
        predicted(LocalDate.of(2026, 9, 1), 0);

        service.fillPredictedDays(TODAY, List.of(monthly("Hitel", "Autó lízing", 28, -61_915)));

        assertThat(placed()).first().satisfies(correction -> {
            assertThat(correction.getCategory().getName()).isEqualTo("Hitel");
            assertThat(correction.getComment()).isEqualTo("Autó lízing");
            assertThat(correction.getAmount()).isEqualTo(-61_915);
            assertThat(correction.isGenerated()).isTrue();
            assertThat(correction.isOnlyMove()).isFalse();
            assertThat(correction.getPairedTransactions()).isEmpty();
        });
    }

    @Test
    void createsACategoryTheDatabaseDoesNotHold() {
        reviewedAugust();
        predicted(LocalDate.of(2026, 9, 1), 0);
        when(categoryRepository.findByName("Új kategória")).thenReturn(Optional.empty());
        when(categoryRepository.save(any(Category.class))).thenAnswer(invocation -> invocation.getArgument(0));

        service.fillPredictedDays(TODAY, List.of(monthly("Új kategória", "Valami", 10, -1_000)));

        ArgumentCaptor<Category> created = ArgumentCaptor.forClass(Category.class);
        verify(categoryRepository).save(created.capture());
        assertThat(created.getValue().getName()).isEqualTo("Új kategória");
    }

    /** A year of a weekly line is fifty-two rows of one category, and one lookup. */
    @Test
    void looksACategoryUpOncePerName() {
        reviewedAugust();
        predicted(LocalDate.of(2026, 9, 1), 0);

        service.fillPredictedDays(TODAY, List.of(
                monthly("Megtakarítás", "Siki Fundi", 8, -20_150),
                monthly("Megtakarítás", "Anna Fundi", 8, -20_150)));

        verify(categoryRepository, times(1)).findByName("Megtakarítás");
    }

    @Test
    void addsTheCorrectionsToTheDaysBalanceOnTopOfTheHistoricalMovement() {
        reviewedAugust();
        predicted(LocalDate.of(2026, 9, 1), 0);

        service.fillPredictedDays(TODAY, List.of(monthly("Bér", "Bér", 10, 5_000)));

        // The day the correction falls on moves by the week's rate and the correction together;
        // the day after moves by the rate alone.
        assertThat(movementOn(LocalDate.of(2026, 9, 10))).isEqualTo(5_000 + AUGUST_RATE);
        assertThat(movementOn(LocalDate.of(2026, 9, 11))).isEqualTo(AUGUST_RATE);
    }

    /** Nothing is booked at the weekend: a correction falling due then goes on the Friday before. */
    @Test
    void placesACorrectionFallingOnAWeekendOnTheFridayBefore() {
        reviewedAugust();
        predicted(LocalDate.of(2026, 9, 1), 0);

        // The 10th falls on a Saturday in October 2026 and on a Sunday in January 2027.
        service.fillPredictedDays(TODAY, List.of(monthly("Bér", "Bér", 10, 5_000)));

        assertThat(placed()).extracting(correction -> correction.getDailyBalance().getDate())
                .contains(LocalDate.of(2026, 10, 9), LocalDate.of(2027, 1, 8))
                .allSatisfy(date -> assertThat(date.getDayOfWeek())
                        .isNotIn(DayOfWeek.SATURDAY, DayOfWeek.SUNDAY));
        assertThat(movementOn(LocalDate.of(2026, 10, 9))).isEqualTo(5_000 + AUGUST_RATE);
    }

    @Test
    void addsEveryCorrectionFallingOnTheSameDay() {
        reviewedAugust();
        predicted(LocalDate.of(2026, 9, 1), 0);

        service.fillPredictedDays(TODAY, List.of(
                monthly("Bér", "Bér", 10, 5_000),
                monthly("Hitel", "Hitel", 10, -2_000)));

        assertThat(movementOn(LocalDate.of(2026, 9, 10))).isEqualTo(5_000 - 2_000 + AUGUST_RATE);
        assertThat(placed()).filteredOn(c -> c.getDailyBalance().getDate().equals(LocalDate.of(2026, 9, 10)))
                .hasSize(2);
    }

    /** Every run rebuilds the days it writes, so it starts by emptying them of corrections. */
    @Test
    void clearsEveryCorrectionOnTheDaysItRewritesBeforeWritingItsOwn() {
        reviewedAugust();
        DailyBalance day = predicted(LocalDate.of(2026, 9, 1), 0);
        Correction stale = new Correction(day, new Category("Bér"), "Bér", 5_000, false, List.of(), true);
        when(correctionRepository.findByDailyBalanceIdIn(anyCollection())).thenReturn(List.of(stale));

        service.fillPredictedDays(TODAY, List.of(monthly("Bér", "Bér", 10, 5_000)));

        verify(correctionRepository).deleteAll(List.of(stale));
        // Counted once, not twice: the earlier row went before this run wrote its own.
        assertThat(movementOn(LocalDate.of(2026, 9, 10))).isEqualTo(5_000 + AUGUST_RATE);
    }

    /** Not only the generated ones: a rewritten day is rebuilt whole, whatever was hanging off it. */
    @Test
    void asksForTheCorrectionsOfEveryDayItRewritesAndNoOther() {
        reviewedAugust();
        DailyBalance predictedDay = predicted(LocalDate.of(2026, 9, 1), 0);
        DailyBalance settledAhead = settled(LocalDate.of(2026, 9, 2), 0);
        DailyBalance manualAhead = store(new DailyBalance(LocalDate.of(2026, 9, 3), 0, true, true, false));

        service.fillPredictedDays(TODAY, List.of());

        assertThat(clearedDayIds())
                .contains(predictedDay.getId())
                .doesNotContain(settledAhead.getId(), manualAhead.getId());
    }

    @Test
    void clearsNothingWhenTheDaysItRewritesHoldNoCorrection() {
        reviewedAugust();
        predicted(LocalDate.of(2026, 9, 1), 0);

        service.fillPredictedDays(TODAY, List.of());

        verify(correctionRepository, never()).deleteAll(any());
    }

    @Test
    void leavesADayItDoesNotWriteWithoutCorrections() {
        reviewedAugust();
        predicted(LocalDate.of(2026, 9, 1), 0);
        settled(LocalDate.of(2026, 9, 10), 900_000);

        service.fillPredictedDays(TODAY, List.of(monthly("Siki bér", "Siki bér", 10, 1_078_446)));

        assertThat(placed()).extracting(correction -> correction.getDailyBalance().getDate())
                .doesNotContain(LocalDate.of(2026, 9, 10));
    }

    @Test
    void placesNothingForALineWhoseSpanEndsBeforeTheProjection() {
        reviewedAugust();
        predicted(LocalDate.of(2026, 9, 1), 0);

        service.fillPredictedDays(TODAY, List.of(new CorrectionDefinition(
                "Hitel", "Régi hitel", null, null, 8, null, -25_000, null, LocalDate.of(2024, 10, 1))));

        assertThat(placed()).isEmpty();
    }

    @Test
    void reportsHowManyDaysAndCorrectionsItWrote() {
        reviewedAugust();
        predicted(LocalDate.of(2026, 9, 1), 0);

        BalancePredictionResult result =
                service.fillPredictedDays(TODAY, List.of(monthly("Bér", "Bér", 10, 5_000)));

        assertThat(result.days()).isEqualTo(303);
        assertThat(result.corrections()).isEqualTo(10);
    }

    /** The day ids whose corrections the run asked for, i.e. the days it meant to rewrite. */
    @SuppressWarnings("unchecked")
    private List<Long> clearedDayIds() {
        ArgumentCaptor<Collection<Long>> captor = ArgumentCaptor.forClass(Collection.class);
        verify(correctionRepository).findByDailyBalanceIdIn(captor.capture());
        return List.copyOf(captor.getValue());
    }

    /** The corrections handed to {@code saveAll}, in the order the projection wrote them. */
    @SuppressWarnings("unchecked")
    private List<Correction> placed() {
        ArgumentCaptor<List<Correction>> captor = ArgumentCaptor.forClass(List.class);
        verify(correctionRepository).saveAll(captor.capture());
        return captor.getValue();
    }

    // ---------------------------------------------------------------- the untouched buffer

    /**
     * A date whose buffer bites: the first day of the month two on from it is 2026-11-01, so a
     * projection made on it may not touch anything before then however early the predicted days
     * start.
     */
    private static final LocalDate LATE = LocalDate.of(2026, 9, 20);

    private static final LocalDate BUFFER_ENDS = LocalDate.of(2026, 11, 1);

    /** August through October reviewed, so a November day still has months to sample back over. */
    private void reviewedThroughOctober() {
        for (LocalDate date = LocalDate.of(2026, 8, 1);
                !date.isAfter(LocalDate.of(2026, 10, 31));
                date = date.plusDays(1)) {
            DailyBalance day = settled(date, 0);
            day.setReviewed(true);
            movements.put(day.getId(), -1_000L);
        }
    }

    @Test
    void startsAtTheFirstDayOfTheMonthTwoMonthsOnEvenWhenPredictedDaysStartEarlier() {
        reviewedThroughOctober();
        predicted(LocalDate.of(2026, 9, 15), 0);
        predicted(LocalDate.of(2026, 10, 20), 0);
        predicted(BUFFER_ENDS, 0);

        service.fillPredictedDays(LATE, List.of());

        assertThat(written()).first().extracting(DailyBalance::getDate).isEqualTo(BUFFER_ENDS);
    }

    @Test
    void leavesTheBalanceOfAPredictedDayInsideTheBufferExactlyAsItWas() {
        reviewedThroughOctober();
        DailyBalance inBuffer = predicted(LocalDate.of(2026, 9, 15), 777_777);
        predicted(BUFFER_ENDS, 0);

        service.fillPredictedDays(LATE, List.of(monthly("Bér", "Bér", 15, 5_000)));

        assertThat(written()).doesNotContain(inBuffer);
        assertThat(inBuffer.getBalance()).isEqualTo(777_777);
    }

    @Test
    void placesNoCorrectionOnADayInsideTheBuffer() {
        reviewedThroughOctober();
        predicted(LocalDate.of(2026, 9, 15), 0);
        predicted(BUFFER_ENDS, 0);

        service.fillPredictedDays(LATE, List.of(monthly("Bér", "Bér", 15, 5_000)));

        assertThat(placed()).extracting(correction -> correction.getDailyBalance().getDate())
                .allSatisfy(date -> assertThat(date).isAfterOrEqualTo(BUFFER_ENDS));
    }

    /** What protects a correction entered by hand is the buffer, so nothing inside it is asked for. */
    @Test
    void doesNotClearTheCorrectionsOfADayInsideTheBuffer() {
        reviewedThroughOctober();
        DailyBalance inBuffer = predicted(LocalDate.of(2026, 9, 15), 0);
        predicted(BUFFER_ENDS, 0);

        service.fillPredictedDays(LATE, List.of());

        assertThat(clearedDayIds()).doesNotContain(inBuffer.getId());
    }

    @Test
    void buildsTheFirstProjectedDayOnTheBalanceTheBufferLeftBehind() {
        reviewedThroughOctober();
        predicted(LocalDate.of(2026, 10, 31), 640_000);
        predicted(BUFFER_ENDS, 0);

        service.fillPredictedDays(LATE, List.of());

        // 2026-11-01 gathers three samples before the walk runs out of months: the weeks centred on
        // 2026-10-01 and 2026-09-01 lie wholly inside the reviewed run and rate at -1 000 a day,
        // while the one centred on 2026-08-01 reaches into a July with no rows and rates lower.
        long movement = (-1_000 + -1_000 + -4_000 / WINDOW) / 3;
        assertThat(balanceOn(BUFFER_ENDS)).isEqualTo(640_000 + movement);
    }

    /** The days handed to {@code saveAll}, in the order the projection wrote them. */
    @SuppressWarnings("unchecked")
    private List<DailyBalance> written() {
        ArgumentCaptor<List<DailyBalance>> captor = ArgumentCaptor.forClass(List.class);
        verify(dailyBalanceRepository).saveAll(captor.capture());
        return captor.getValue();
    }

    /**
     * What a day's balance moved by: the historical rate for it plus whatever corrections fell on
     * it. Read as a difference rather than as an absolute, since the balance on any one day also
     * carries every day before it back to the origin.
     */
    private long movementOn(LocalDate date) {
        return balanceOn(date) - balanceOn(date.minusDays(1));
    }

    private long balanceOn(LocalDate date) {
        return written().stream()
                .filter(day -> day.getDate().equals(date))
                .findFirst()
                .orElseThrow(() -> new AssertionError("nothing was written for " + date))
                .getBalance();
    }

    /**
     * Every day of August 2026, reviewed, with 1 000 going out on each -- so any seven-day window
     * inside the month rates at -1 000 a day, whichever date it is centred on.
     */
    private void reviewedAugust() {
        for (int dayOfMonth = 1; dayOfMonth <= 31; dayOfMonth++) {
            DailyBalance day = settled(LocalDate.of(2026, 8, dayOfMonth), 0);
            day.setReviewed(true);
            movements.put(day.getId(), -1_000L);
        }
    }

    /** A reviewed seven-day window centred on {@code centre}, with {@code amount} on the centre. */
    private void reviewedWeekAround(LocalDate centre, long amount) {
        for (int offset = -ExpectedMovement.WINDOW_RADIUS;
                offset <= ExpectedMovement.WINDOW_RADIUS;
                offset++) {
            settled(centre.plusDays(offset), 0).setReviewed(true);
        }
        movements.put(stored.get(centre).getId(), amount);
    }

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
