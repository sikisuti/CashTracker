package com.cashtracker.dailybalance;

import com.cashtracker.correction.CorrectionRepository;
import com.cashtracker.transaction.DailyAmountSum;
import com.cashtracker.transaction.TransactionRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.entry;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class UnpairedSpendServiceTest {

    @Mock
    private DailyBalanceRepository dailyBalanceRepository;

    @Mock
    private TransactionRepository transactionRepository;

    @Mock
    private CorrectionRepository correctionRepository;

    @InjectMocks
    private UnpairedSpendService service;

    private static final LocalDate DATE = LocalDate.of(2026, 8, 19);

    @Test
    void takesWhatThePairedCorrectionsClaimOffTheDaysTransactions() {
        DailyBalance day = settled(1L, DATE);
        when(transactionRepository.sumAmountsPerDay()).thenReturn(List.of(new DailyAmountSum(1L, -64_775L)));
        when(correctionRepository.sumPairedAmountsPerDay()).thenReturn(List.of(new DailyAmountSum(1L, -62_237L)));

        assertThat(service.forDay(day)).isEqualTo(-2_538L);
    }

    /** A correction worth less than the row it claims leaves the rest of it standing as spending. */
    @Test
    void keepsTheRemainderOfAPartlyClaimedTransaction() {
        DailyBalance day = settled(1L, DATE);
        when(transactionRepository.sumAmountsPerDay()).thenReturn(List.of(new DailyAmountSum(1L, -20_000L)));
        when(correctionRepository.sumPairedAmountsPerDay()).thenReturn(List.of(new DailyAmountSum(1L, -15_893L)));

        assertThat(service.forDay(day)).isEqualTo(-4_107L);
    }

    @Test
    void readsADayWithNeitherTotalAsHavingSpentNothing() {
        DailyBalance day = settled(1L, DATE);
        when(transactionRepository.sumAmountsPerDay()).thenReturn(List.of());
        when(correctionRepository.sumPairedAmountsPerDay()).thenReturn(List.of());

        assertThat(service.forDay(day)).isZero();
    }

    @Test
    void answersEveryDayAskedAboutInOneRead() {
        DailyBalance first = settled(1L, DATE);
        DailyBalance second = settled(2L, DATE.plusDays(1));
        when(transactionRepository.sumAmountsPerDay())
                .thenReturn(List.of(new DailyAmountSum(1L, -9_800L), new DailyAmountSum(2L, -3_200L)));
        when(correctionRepository.sumPairedAmountsPerDay()).thenReturn(List.of(new DailyAmountSum(1L, -6_600L)));

        assertThat(service.forDays(List.of(first, second)))
                .containsEntry(DATE, -3_200L)
                .containsEntry(DATE.plusDays(1), -3_200L);

        verify(transactionRepository).sumAmountsPerDay();
        verify(correctionRepository).sumPairedAmountsPerDay();
    }

    /** A day whose corrections claim more than its transactions held is not clamped at nothing. */
    @Test
    void reportsTheOvershootOfACorrectionWorthMoreThanTheTransactionItClaims() {
        DailyBalance day = settled(1L, DATE);
        when(transactionRepository.sumAmountsPerDay()).thenReturn(List.of(new DailyAmountSum(1L, -100_000L)));
        when(correctionRepository.sumPairedAmountsPerDay()).thenReturn(List.of(new DailyAmountSum(1L, -120_000L)));

        assertThat(service.forDay(day)).isEqualTo(20_000L);
    }

    /** Keyed by day and read by the projection as well as by the column, so it covers every day. */
    @Test
    void keysTheWholeTableByDayIncludingOneItsCorrectionsClaimEntirely() {
        when(transactionRepository.sumAmountsPerDay())
                .thenReturn(List.of(new DailyAmountSum(1L, -9_800L), new DailyAmountSum(2L, -3_200L)));
        when(correctionRepository.sumPairedAmountsPerDay()).thenReturn(List.of(new DailyAmountSum(2L, -3_200L)));

        assertThat(service.perDay()).containsExactlyInAnyOrderEntriesOf(Map.of(1L, -9_800L, 2L, 0L));
    }

    /** A correction claiming a transaction of a day holding none of its own still counts against it. */
    @Test
    void countsAPairedCorrectionOnADayTheTransactionTotalsSaidNothingAbout() {
        when(transactionRepository.sumAmountsPerDay()).thenReturn(List.of());
        when(correctionRepository.sumPairedAmountsPerDay()).thenReturn(List.of(new DailyAmountSum(1L, -5_000L)));

        assertThat(service.perDay()).containsExactly(entry(1L, 5_000L));
    }

    /**
     * A predicted day has no transactions to add up, so it gets the projection's own figure -- the
     * average of what the same date in the months before cost. Six reviewed weeks of a steady
     * 700 a day make it exactly that.
     */
    @Test
    void projectsAPredictedDayFromTheSameDateInTheMonthsBefore() {
        LocalDate predicted = LocalDate.of(2026, 12, 10);
        List<DailyBalance> stored = new ArrayList<>();
        List<DailyAmountSum> movements = new ArrayList<>();

        long id = 1;
        for (LocalDate date = LocalDate.of(2026, 1, 1); date.isBefore(predicted); date = date.plusDays(1)) {
            stored.add(day(id, date, false, true));
            movements.add(new DailyAmountSum(id, -700L));
            id++;
        }

        DailyBalance day = day(id, predicted, true, false);
        stored.add(day);
        when(dailyBalanceRepository.findAll()).thenReturn(stored);
        when(transactionRepository.sumAmountsPerDay()).thenReturn(movements);
        when(correctionRepository.sumPairedAmountsPerDay()).thenReturn(List.of());

        assertThat(service.forDay(day)).isEqualTo(-700L);
    }

    /**
     * And the history it averages is the precise reading, not the transactions no correction
     * touched: six weeks of a 1 000 a day charge that a 700 correction only partly claims project
     * the 300 left over, never nothing.
     */
    @Test
    void averagesWhatTheCorrectionsLeaveBehindRatherThanOnlyTheRowsNoneClaims() {
        LocalDate predicted = LocalDate.of(2026, 12, 10);
        List<DailyBalance> stored = new ArrayList<>();
        List<DailyAmountSum> moved = new ArrayList<>();
        List<DailyAmountSum> claimed = new ArrayList<>();

        long id = 1;
        for (LocalDate date = LocalDate.of(2026, 1, 1); date.isBefore(predicted); date = date.plusDays(1)) {
            stored.add(day(id, date, false, true));
            moved.add(new DailyAmountSum(id, -1_000L));
            claimed.add(new DailyAmountSum(id, -700L));
            id++;
        }

        DailyBalance day = day(id, predicted, true, false);
        stored.add(day);
        when(dailyBalanceRepository.findAll()).thenReturn(stored);
        when(transactionRepository.sumAmountsPerDay()).thenReturn(moved);
        when(correctionRepository.sumPairedAmountsPerDay()).thenReturn(claimed);

        assertThat(service.forDay(day)).isEqualTo(-300L);
    }

    /** Nothing to sample from is reported as no movement rather than guessed at. */
    @Test
    void projectsNoMovementForAPredictedDayWithNoHistoryBehindIt() {
        DailyBalance day = day(1L, DATE, true, false);
        when(dailyBalanceRepository.findAll()).thenReturn(List.of(day));
        when(transactionRepository.sumAmountsPerDay()).thenReturn(List.of());
        when(correctionRepository.sumPairedAmountsPerDay()).thenReturn(List.of());

        assertThat(service.forDay(day)).isZero();
    }

    /**
     * A day an import settled but nobody has ticked shows its transactions with the forecast added
     * on top -- the figure its balance moves by, which counts what may still be missing from it.
     */
    @Test
    void addsTheForecastToTheTransactionsOfADayNobodyHasReviewed() {
        LocalDate date = LocalDate.of(2026, 12, 10);
        List<DailyBalance> stored = new ArrayList<>();
        List<DailyAmountSum> movements = new ArrayList<>();

        long id = 1;
        for (LocalDate past = LocalDate.of(2026, 1, 1); past.isBefore(date); past = past.plusDays(1)) {
            stored.add(day(id, past, false, true));
            movements.add(new DailyAmountSum(id, -700L));
            id++;
        }

        DailyBalance day = day(id, date, false, false);
        stored.add(day);
        movements.add(new DailyAmountSum(id, -5_000L));
        when(dailyBalanceRepository.findAll()).thenReturn(stored);
        when(transactionRepository.sumAmountsPerDay()).thenReturn(movements);
        when(correctionRepository.sumPairedAmountsPerDay()).thenReturn(List.of());

        assertThat(service.forDay(day)).isEqualTo(-5_700L);
    }

    /** A reviewed day shows what was booked to it alone, even one still flagged predicted. */
    @Test
    void showsAReviewedDayWithoutTheForecastEvenWhenItIsStillMarkedPredicted() {
        DailyBalance day = day(1L, DATE, true, true);
        when(transactionRepository.sumAmountsPerDay()).thenReturn(List.of(new DailyAmountSum(1L, -1_200L)));
        when(correctionRepository.sumPairedAmountsPerDay()).thenReturn(List.of());

        assertThat(service.forDay(day)).isEqualTo(-1_200L);
    }

    /** A reviewed day alone never pays for the whole-table read the forecast needs. */
    @Test
    void readsTheStoredDaysOnlyWhenSomeDayIsUnreviewed() {
        when(transactionRepository.sumAmountsPerDay()).thenReturn(List.of());
        when(correctionRepository.sumPairedAmountsPerDay()).thenReturn(List.of());

        service.forDay(settled(1L, DATE));

        verify(dailyBalanceRepository, never()).findAll();
    }

    @Test
    void answersNothingWhenAskedAboutNoDays() {
        assertThat(service.forDays(List.of())).isEmpty();
    }

    /** A day an import settled and somebody went over: its figure is its own rows alone. */
    private static DailyBalance settled(long id, LocalDate date) {
        return day(id, date, false, true);
    }

    /** The entities are unsaved, so their ids are null -- give them ones the totals can be keyed by. */
    private static DailyBalance day(long id, LocalDate date, boolean predicted, boolean reviewed) {
        DailyBalance day = new DailyBalance(date, 4_818_549, false, predicted, reviewed);
        ReflectionTestUtils.setField(day, "id", id);
        return day;
    }
}
