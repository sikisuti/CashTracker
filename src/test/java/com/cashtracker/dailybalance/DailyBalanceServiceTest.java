package com.cashtracker.dailybalance;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import com.cashtracker.category.Category;
import com.cashtracker.category.CategoryRepository;
import com.cashtracker.correction.Correction;
import com.cashtracker.correction.CorrectionDto;
import com.cashtracker.correction.CorrectionRepository;
import com.cashtracker.correction.UpcomingCorrectionDto;
import com.cashtracker.transaction.Transaction;
import com.cashtracker.transaction.TransactionRepository;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class DailyBalanceServiceTest {

    @Mock
    private DailyBalanceRepository repository;

    @Mock
    private TransactionRepository transactionRepository;

    @Mock
    private CorrectionRepository correctionRepository;

    @Mock
    private CategoryRepository categoryRepository;

    @Mock
    private UnpairedSpendService unpairedSpend;

    @Mock
    private BalanceRecalculationService recalculation;

    @InjectMocks
    private DailyBalanceService service;

    private static final LocalDate DATE = LocalDate.of(2026, 8, 19);

    @Test
    void queriesWithAnExclusiveUpperBoundOneDayPastTheRequestedRange() {
        when(repository.findByDateGreaterThanEqualAndDateLessThanOrderByDateAsc(any(), any()))
                .thenReturn(List.of());

        service.findInRange(LocalDate.of(2025, 8, 1), LocalDate.of(2027, 8, 31));

        ArgumentCaptor<LocalDate> from = ArgumentCaptor.forClass(LocalDate.class);
        ArgumentCaptor<LocalDate> toExclusive = ArgumentCaptor.forClass(LocalDate.class);
        verify(repository).findByDateGreaterThanEqualAndDateLessThanOrderByDateAsc(
                from.capture(), toExclusive.capture());

        assertThat(from.getValue()).isEqualTo(LocalDate.of(2025, 8, 1));
        assertThat(toExclusive.getValue()).isEqualTo(LocalDate.of(2027, 9, 1));
    }

    @Test
    void mapsEntitiesToDtos() {
        when(repository.findByDateGreaterThanEqualAndDateLessThanOrderByDateAsc(any(), any()))
                .thenReturn(List.of(new DailyBalance(LocalDate.of(2026, 8, 19), 4818549, true, false, true)));
        when(unpairedSpend.forDays(any())).thenReturn(Map.of(LocalDate.of(2026, 8, 19), -3200L));

        assertThat(service.findInRange(LocalDate.of(2026, 8, 1), LocalDate.of(2026, 8, 31)))
                .containsExactly(new DailyBalanceDto(LocalDate.of(2026, 8, 19), 4818549, true, false, true, -3200));
    }

    /** A day the calculator says nothing about spent nothing -- there is no such thing as unknown. */
    @Test
    void readsADayMissingFromTheSpendMapAsHavingSpentNothing() {
        when(repository.findByDateGreaterThanEqualAndDateLessThanOrderByDateAsc(any(), any()))
                .thenReturn(List.of(new DailyBalance(LocalDate.of(2026, 8, 19), 4818549, true, false, true)));
        when(unpairedSpend.forDays(any())).thenReturn(Map.of());

        assertThat(service.findInRange(LocalDate.of(2026, 8, 1), LocalDate.of(2026, 8, 31)))
                .singleElement()
                .satisfies(day -> assertThat(day.unpairedSpend()).isZero());
    }

    @Test
    void rejectsAnInvertedRange() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> service.findInRange(LocalDate.of(2026, 9, 1), LocalDate.of(2026, 8, 1)));
    }

    @Test
    void collectsTheTransactionsAndCorrectionsOfTheRequestedDay() {
        DailyBalance day = new DailyBalance(DATE, 4818549, false, false, false);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(unpairedSpend.forDay(day)).thenReturn(-2700L);
        Category groceries = new Category("Elelmiszer");
        when(transactionRepository.findByDailyBalanceIdOrderByTransactionDateTimeAscIdAsc(day.getId()))
                .thenReturn(List.of(new Transaction(day, "kartyas vasarlas",
                        LocalDateTime.of(2026, 8, 19, 10, 30), -3200, "1234", "Bolt", "kenyer", groceries)));
        when(correctionRepository.findByDailyBalanceIdOrderByIdAsc(day.getId()))
                .thenReturn(List.of(new Correction(day, groceries, "keszpenz", -500, false, Set.of())));

        DayDetailsDto details = service.findDetails(DATE).orElseThrow();

        assertThat(details.balance()).isEqualTo(new DailyBalanceDto(DATE, 4818549, false, false, false, -2700));
        assertThat(details.transactions()).singleElement()
                .satisfies(transaction -> {
                    assertThat(transaction.amount()).isEqualTo(-3200);
                    assertThat(transaction.category()).isEqualTo("Elelmiszer");
                });
        assertThat(details.corrections()).singleElement()
                .satisfies(correction -> {
                    assertThat(correction.amount()).isEqualTo(-500);
                    assertThat(correction.pairedTransactionIds()).isEmpty();
                });
    }

    @Test
    void findsNoDetailsForADayWithoutAStoredBalance() {
        when(repository.findByDate(DATE)).thenReturn(Optional.empty());

        assertThat(service.findDetails(DATE)).isEmpty();
    }

    @Test
    void savesTheDayWithTheNewReviewedFlag() {
        DailyBalance day = new DailyBalance(DATE, 4818549, false, false, false);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(repository.save(day)).thenAnswer(invocation -> invocation.getArgument(0));
        when(unpairedSpend.forDay(day)).thenReturn(-2700L);

        assertThat(service.setReviewed(DATE, true)).get()
                .isEqualTo(new DailyBalanceDto(DATE, 4818549, false, false, true, -2700));
        assertThat(day.isReviewed()).isTrue();
    }

    @Test
    void reviewsNothingWhenTheDayHasNoStoredBalance() {
        when(repository.findByDate(DATE)).thenReturn(Optional.empty());

        assertThat(service.setReviewed(DATE, true)).isEmpty();
        verify(repository, never()).save(any());
    }

    /** The entities are unsaved, so their ids are null -- give them ones the filters can match. */
    private static DailyBalance storedDay(boolean reviewed) {
        DailyBalance day = new DailyBalance(DATE, 4818549, false, false, reviewed);
        ReflectionTestUtils.setField(day, "id", 42L);
        return day;
    }

    private static DailyBalance otherDay() {
        DailyBalance day = new DailyBalance(DATE.minusDays(1), 100, false, false, false);
        ReflectionTestUtils.setField(day, "id", 43L);
        return day;
    }

    private static Transaction transactionOf(DailyBalance day, long id) {
        return transactionOf(day, id, -3200);
    }

    private static Transaction transactionOf(DailyBalance day, long id, long amount) {
        Transaction transaction = new Transaction(day, "kartyas vasarlas", LocalDateTime.of(2026, 8, 19, 10, 30),
                amount, "1234", "Bolt", "kenyer", new Category("Elelmiszer"));
        ReflectionTestUtils.setField(transaction, "id", id);
        return transaction;
    }

    private static Correction correctionOf(DailyBalance day, Transaction... paired) {
        return new Correction(day, new Category("Elelmiszer"), "keszpenz", -500, false, Set.of(paired));
    }

    private static final CorrectionRequest NEW_CORRECTION =
            new CorrectionRequest("Elelmiszer", "keszpenz", -500L, true);

    @Test
    void addsTheCorrectionToTheDayUnderTheNamedCategory() {
        DailyBalance day = storedDay(false);
        Category groceries = new Category("Elelmiszer");
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(categoryRepository.findByName("Elelmiszer")).thenReturn(Optional.of(groceries));
        when(correctionRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.addCorrection(DATE, NEW_CORRECTION)).get()
                .isEqualTo(new CorrectionDto(null, "Elelmiszer", "keszpenz", -500, true, false, List.of()));

        ArgumentCaptor<Correction> saved = ArgumentCaptor.forClass(Correction.class);
        verify(correctionRepository).save(saved.capture());
        assertThat(saved.getValue().getDailyBalance()).isSameAs(day);
        assertThat(saved.getValue().getCategory()).isSameAs(groceries);
    }

    /** The day summary's form names no transaction -- one added from there is paired afterwards. */
    @Test
    void addsACorrectionThatClaimsNoTransactionYet() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(false)));
        when(categoryRepository.findByName("Elelmiszer")).thenReturn(Optional.of(new Category("Elelmiszer")));
        when(correctionRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.addCorrection(DATE, NEW_CORRECTION)).get()
                .extracting(CorrectionDto::pairedTransactionIds).isEqualTo(List.of());
        verify(transactionRepository, never()).findById(any());
    }

    /** The button on a transaction's row: the correction and its claim on that row, written once. */
    @Test
    void addsACorrectionAlreadyClaimingTheTransactionItWasWrittenAgainst() {
        DailyBalance day = storedDay(false);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(categoryRepository.findByName("Elelmiszer")).thenReturn(Optional.of(new Category("Elelmiszer")));
        when(transactionRepository.findById(7L)).thenReturn(Optional.of(transactionOf(day, 7L)));
        when(correctionRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.addCorrection(DATE, PAIRED_CORRECTION)).get()
                .extracting(CorrectionDto::pairedTransactionIds).isEqualTo(List.of(7L));
    }

    /**
     * Unlike pairing a stored correction, which has no amount to go on and stores the sum of what
     * it claims. Here one was typed alongside the claim, and a correction may be worth less than
     * the transaction it points at -- the remainder is spending like any other.
     */
    @Test
    void keepsTheAmountOfACorrectionAddedAlreadyClaimingATransaction() {
        DailyBalance day = storedDay(false);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(categoryRepository.findByName("Elelmiszer")).thenReturn(Optional.of(new Category("Elelmiszer")));
        when(transactionRepository.findById(7L)).thenReturn(Optional.of(transactionOf(day, 7L, -3200)));
        when(correctionRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.addCorrection(DATE, PAIRED_CORRECTION)).get()
                .extracting(CorrectionDto::amount).isEqualTo(-500L);
    }

    @Test
    void rejectsANewCorrectionClaimingATransactionOfAnotherDay() {
        DailyBalance day = storedDay(false);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(categoryRepository.findByName("Elelmiszer")).thenReturn(Optional.of(new Category("Elelmiszer")));
        when(transactionRepository.findById(7L)).thenReturn(Optional.of(transactionOf(otherDay(), 7L)));

        assertThatIllegalArgumentException().isThrownBy(() -> service.addCorrection(DATE, PAIRED_CORRECTION));
        verify(correctionRepository, never()).save(any());
    }

    @Test
    void trimsTheCommentOfANewCorrection() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(false)));
        when(categoryRepository.findByName("Elelmiszer")).thenReturn(Optional.of(new Category("Elelmiszer")));
        when(correctionRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.addCorrection(DATE, new CorrectionRequest("Elelmiszer", "  keszpenz  ", -500L, false)))
                .get().extracting(CorrectionDto::comment).isEqualTo("keszpenz");
    }

    @Test
    void addsNothingWhenTheDayHasNoStoredBalance() {
        when(repository.findByDate(DATE)).thenReturn(Optional.empty());

        assertThat(service.addCorrection(DATE, NEW_CORRECTION)).isEmpty();
        verify(correctionRepository, never()).save(any());
    }

    /** Symmetric with pairing: a settled day takes no new rows either. */
    @Test
    void rejectsANewCorrectionOnAReviewedDay() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(true)));

        assertThatIllegalArgumentException().isThrownBy(() -> service.addCorrection(DATE, NEW_CORRECTION));
        verify(correctionRepository, never()).save(any());
    }

    @Test
    void rejectsANewCorrectionUnderACategoryThatIsNotThere() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(false)));
        when(categoryRepository.findByName("Elelmiszer")).thenReturn(Optional.empty());

        assertThatIllegalArgumentException().isThrownBy(() -> service.addCorrection(DATE, NEW_CORRECTION));
        verify(correctionRepository, never()).save(any());
    }

    private static final CorrectionRequest PAIRED_CORRECTION =
            new CorrectionRequest("Elelmiszer", "keszpenz", -500L, true, List.of(7L));

    private static final CorrectionRequest EDITED_CORRECTION =
            new CorrectionRequest("Lakas", "aramszamla", -12000L, false);

    @Test
    void rewritesEveryFieldOfAStoredCorrection() {
        DailyBalance day = storedDay(false);
        Correction correction = correctionOf(day);
        Category housing = new Category("Lakas");
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(categoryRepository.findByName("Lakas")).thenReturn(Optional.of(housing));
        when(correctionRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.updateCorrection(DATE, 3L, EDITED_CORRECTION)).get()
                .isEqualTo(new CorrectionDto(null, "Lakas", "aramszamla", -12000, false, false, List.of()));
        assertThat(correction.getCategory()).isSameAs(housing);
    }

    /** As on the way in: a comment padded by the field it was typed in is stored without it. */
    @Test
    void trimsTheCommentOfAnEditedCorrection() {
        DailyBalance day = storedDay(false);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correctionOf(day)));
        when(categoryRepository.findByName("Lakas")).thenReturn(Optional.of(new Category("Lakas")));
        when(correctionRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.updateCorrection(DATE, 3L,
                new CorrectionRequest("Lakas", "  aramszamla  ", -12000L, false)))
                .get().extracting(CorrectionDto::comment).isEqualTo("aramszamla");
    }

    /** Pairing is its own edit; a form that does not show what a row claims must not release it. */
    @Test
    void leavesWhatAnEditedCorrectionClaimsAlone() {
        DailyBalance day = storedDay(false);
        Correction correction = correctionOf(day, transactionOf(day, 7L));
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(categoryRepository.findByName("Lakas")).thenReturn(Optional.of(new Category("Lakas")));
        when(correctionRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.updateCorrection(DATE, 3L, EDITED_CORRECTION)).get()
                .extracting(CorrectionDto::pairedTransactionIds).isEqualTo(List.of(7L));
        // The amount is the caller's even here: a correction may be worth less than what it claims.
        assertThat(correction.getAmount()).isEqualTo(-12000);
    }

    @Test
    void rewritesNothingWhenTheCorrectionIsNotThere() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(false)));
        when(correctionRepository.findById(3L)).thenReturn(Optional.empty());

        assertThat(service.updateCorrection(DATE, 3L, EDITED_CORRECTION)).isEmpty();
        verify(correctionRepository, never()).save(any());
    }

    @Test
    void rejectsAnEditOnAReviewedDay() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(true)));

        assertThatIllegalArgumentException()
                .isThrownBy(() -> service.updateCorrection(DATE, 3L, EDITED_CORRECTION));
        verify(correctionRepository, never()).save(any());
    }

    @Test
    void rejectsAnEditUnderACategoryThatIsNotThere() {
        DailyBalance day = storedDay(false);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correctionOf(day)));
        when(categoryRepository.findByName("Lakas")).thenReturn(Optional.empty());

        assertThatIllegalArgumentException()
                .isThrownBy(() -> service.updateCorrection(DATE, 3L, EDITED_CORRECTION));
        verify(correctionRepository, never()).save(any());
    }

    /** Deleted through the persistence context, so the join rows it owns go with it. */
    @Test
    void deletesACorrectionOfTheDay() {
        DailyBalance day = storedDay(false);
        Correction correction = correctionOf(day, transactionOf(day, 7L));
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));

        assertThat(service.deleteCorrection(DATE, 3L)).isTrue();
        verify(correctionRepository).delete(correction);
    }

    @Test
    void deletesNothingWhenTheDayHasNoStoredBalance() {
        when(repository.findByDate(DATE)).thenReturn(Optional.empty());

        assertThat(service.deleteCorrection(DATE, 3L)).isFalse();
        verify(correctionRepository, never()).delete(any());
    }

    @Test
    void deletesNothingWhenTheCorrectionIsNotThere() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(false)));
        when(correctionRepository.findById(3L)).thenReturn(Optional.empty());

        assertThat(service.deleteCorrection(DATE, 3L)).isFalse();
        verify(correctionRepository, never()).delete(any());
    }

    /** Deleting by id alone would let one day's button remove another day's row. */
    @Test
    void deletesNothingWhenTheCorrectionBelongsToAnotherDay() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(false)));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correctionOf(otherDay())));

        assertThat(service.deleteCorrection(DATE, 3L)).isFalse();
        verify(correctionRepository, never()).delete(any());
    }

    @Test
    void rejectsADeleteOnAReviewedDay() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(true)));

        assertThatIllegalArgumentException().isThrownBy(() -> service.deleteCorrection(DATE, 3L));
        verify(correctionRepository, never()).delete(any());
    }

    /** The whole point of the join table: one correction covering several of the day's rows. */
    @Test
    void pairsTheCorrectionWithEveryChosenTransaction() {
        DailyBalance day = storedDay(false);
        Correction correction = correctionOf(day);
        Transaction first = transactionOf(day, 7L);
        Transaction second = transactionOf(day, 9L);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(transactionRepository.findById(7L)).thenReturn(Optional.of(first));
        when(transactionRepository.findById(9L)).thenReturn(Optional.of(second));
        when(correctionRepository.save(correction)).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.setPairedTransactions(DATE, 3L, List.of(7L, 9L))).get()
                .extracting(CorrectionDto::pairedTransactionIds)
                .satisfies(ids -> assertThat((List<Long>) ids).containsExactlyInAnyOrder(7L, 9L));
        assertThat(correction.getPairedTransactions()).containsExactlyInAnyOrder(first, second);
    }

    /** A PUT sets the whole collection, so what was there before and is not named now is gone. */
    @Test
    void replacesTheTransactionsPairedBefore() {
        DailyBalance day = storedDay(false);
        Correction correction = correctionOf(day, transactionOf(day, 7L));
        Transaction second = transactionOf(day, 9L);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(transactionRepository.findById(9L)).thenReturn(Optional.of(second));
        when(correctionRepository.save(correction)).thenAnswer(invocation -> invocation.getArgument(0));

        service.setPairedTransactions(DATE, 3L, List.of(9L));

        assertThat(correction.getPairedTransactions()).containsExactly(second);
    }

    /** A correction re-categorising transactions is worth exactly what it re-categorises. */
    @Test
    void rewritesTheAmountToTheSumOfWhatTheCorrectionClaims() {
        DailyBalance day = storedDay(false);
        Correction correction = correctionOf(day);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(transactionRepository.findById(7L)).thenReturn(Optional.of(transactionOf(day, 7L, -3200)));
        when(transactionRepository.findById(9L)).thenReturn(Optional.of(transactionOf(day, 9L, -6600)));
        when(correctionRepository.save(correction)).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.setPairedTransactions(DATE, 3L, List.of(7L, 9L))).get()
                .extracting(CorrectionDto::amount).isEqualTo(-9800L);
        assertThat(correction.getAmount()).isEqualTo(-9800);
    }

    /** Re-pairing sums the new selection, not the one it replaces. */
    @Test
    void rewritesTheAmountAgainWhenThePairingChanges() {
        DailyBalance day = storedDay(false);
        Correction correction = correctionOf(day, transactionOf(day, 7L, -3200));
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(transactionRepository.findById(9L)).thenReturn(Optional.of(transactionOf(day, 9L, -6600)));
        when(correctionRepository.save(correction)).thenAnswer(invocation -> invocation.getArgument(0));

        service.setPairedTransactions(DATE, 3L, List.of(9L));

        assertThat(correction.getAmount()).isEqualTo(-6600);
    }

    /** The sum follows the pairings, so a transaction named twice must not be counted twice. */
    @Test
    void countsATransactionOnceInTheSumHoweverOftenItIsNamed() {
        DailyBalance day = storedDay(false);
        Correction correction = correctionOf(day);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(transactionRepository.findById(7L)).thenReturn(Optional.of(transactionOf(day, 7L, -3200)));
        when(correctionRepository.save(correction)).thenAnswer(invocation -> invocation.getArgument(0));

        service.setPairedTransactions(DATE, 3L, List.of(7L, 7L));

        assertThat(correction.getAmount()).isEqualTo(-3200);
    }

    /** Nothing keeps the overwritten figure, so releasing the pairings leaves the sum standing. */
    @Test
    void leavesTheSummedAmountBehindWhenThePairingsAreReleased() {
        DailyBalance day = storedDay(false);
        Correction correction = correctionOf(day);
        // Pairing is what overwrote the amount; -500 was gone the moment this ran.
        correction.setPairedTransactions(List.of(transactionOf(day, 7L, -3200)));
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(correctionRepository.save(correction)).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.clearPairedTransactions(DATE, 3L)).get()
                .extracting(CorrectionDto::amount).isEqualTo(-3200L);
    }

    @Test
    void collapsesRepeatsInTheChosenTransactions() {
        DailyBalance day = storedDay(false);
        Correction correction = correctionOf(day);
        Transaction transaction = transactionOf(day, 7L);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(transactionRepository.findById(7L)).thenReturn(Optional.of(transaction));
        when(correctionRepository.save(correction)).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.setPairedTransactions(DATE, 3L, List.of(7L, 7L))).get()
                .extracting(CorrectionDto::pairedTransactionIds).isEqualTo(List.of(7L));
    }

    @Test
    void pairsNothingWhenTheDayHasNoStoredBalance() {
        when(repository.findByDate(DATE)).thenReturn(Optional.empty());

        assertThat(service.setPairedTransactions(DATE, 3L, List.of(7L))).isEmpty();
        verify(correctionRepository, never()).save(any());
    }

    @Test
    void pairsNothingWhenTheCorrectionBelongsToAnotherDay() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(false)));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correctionOf(otherDay())));

        assertThat(service.setPairedTransactions(DATE, 3L, List.of(7L))).isEmpty();
        verify(correctionRepository, never()).save(any());
    }

    /** Pairing across days would attribute one day's spending to another's correction. */
    @Test
    void rejectsATransactionFromAnotherDay() {
        DailyBalance day = storedDay(false);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correctionOf(day)));
        when(transactionRepository.findById(7L)).thenReturn(Optional.of(transactionOf(otherDay(), 7L)));

        assertThatIllegalArgumentException()
                .isThrownBy(() -> service.setPairedTransactions(DATE, 3L, List.of(7L)));
        verify(correctionRepository, never()).save(any());
    }

    /** A reviewed day is settled -- its pairings are not up for editing any more. */
    @Test
    void rejectsPairingOnAReviewedDay() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(true)));

        assertThatIllegalArgumentException()
                .isThrownBy(() -> service.setPairedTransactions(DATE, 3L, List.of(7L)));
        verify(correctionRepository, never()).save(any());
    }

    @Test
    void releasesEveryPairingAtOnceAndLeavesTheCorrectionItself() {
        DailyBalance day = storedDay(false);
        Correction correction = correctionOf(day, transactionOf(day, 7L), transactionOf(day, 9L));
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(correctionRepository.save(correction)).thenAnswer(invocation -> invocation.getArgument(0));

        CorrectionDto unpaired = service.clearPairedTransactions(DATE, 3L).orElseThrow();

        assertThat(unpaired.pairedTransactionIds()).isEmpty();
        assertThat(unpaired.amount()).isEqualTo(-500);
        assertThat(correction.getPairedTransactions()).isEmpty();
    }

    /** Asking for a state that already holds is not an error, so a double click is harmless. */
    @Test
    void clearingACorrectionThatClaimsNothingChangesNothing() {
        DailyBalance day = storedDay(false);
        Correction correction = correctionOf(day);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(correctionRepository.save(correction)).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.clearPairedTransactions(DATE, 3L)).get()
                .extracting(CorrectionDto::pairedTransactionIds).isEqualTo(List.of());
    }

    @Test
    void unpairsNothingWhenTheCorrectionBelongsToAnotherDay() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(false)));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correctionOf(otherDay())));

        assertThat(service.clearPairedTransactions(DATE, 3L)).isEmpty();
        verify(correctionRepository, never()).save(any());
    }

    /** Symmetric with pairing: undoing one on a settled day could not be redone. */
    @Test
    void rejectsUnpairingOnAReviewedDay() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(true)));

        assertThatIllegalArgumentException().isThrownBy(() -> service.clearPairedTransactions(DATE, 3L));
        verify(correctionRepository, never()).save(any());
    }

    private static final LocalDate TARGET = DATE.plusDays(3);

    /** The stored day the dragged correction is dropped on: another one, and open like the first. */
    private static DailyBalance targetDay(boolean reviewed) {
        DailyBalance day = new DailyBalance(TARGET, 5000, false, false, reviewed);
        ReflectionTestUtils.setField(day, "id", 44L);
        return day;
    }

    @Test
    void movesTheCorrectionToTheDayItWasDroppedOn() {
        DailyBalance day = storedDay(false);
        DailyBalance target = targetDay(false);
        Correction correction = correctionOf(day);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(repository.findByDate(TARGET)).thenReturn(Optional.of(target));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(correctionRepository.save(correction)).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.moveCorrection(DATE, 3L, TARGET)).get()
                .isEqualTo(new CorrectionDto(null, "Elelmiszer", "keszpenz", -500, false, false, List.of()));
        assertThat(correction.getDailyBalance()).isSameAs(target);
    }

    /** The row carries its own figures across; a move is not a re-reckoning of anything. */
    @Test
    void movesTheCorrectionWithItsAmountAndCategoryUntouched() {
        DailyBalance day = storedDay(false);
        Correction correction = correctionOf(day);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(repository.findByDate(TARGET)).thenReturn(Optional.of(targetDay(false)));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(correctionRepository.save(correction)).thenAnswer(invocation -> invocation.getArgument(0));

        service.moveCorrection(DATE, 3L, TARGET);

        assertThat(correction.getAmount()).isEqualTo(-500);
        assertThat(correction.getCategory().getName()).isEqualTo("Elelmiszer");
        assertThat(correction.getComment()).isEqualTo("keszpenz");
    }

    /** Its pairings are this day's transactions, and they are not going anywhere. */
    @Test
    void refusesToMoveACorrectionThatReCategorisesTransactions() {
        DailyBalance day = storedDay(false);
        Correction correction = correctionOf(day, transactionOf(day, 7L));
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));

        assertThatIllegalArgumentException().isThrownBy(() -> service.moveCorrection(DATE, 3L, TARGET));
        assertThat(correction.getDailyBalance()).isSameAs(day);
        verify(correctionRepository, never()).save(any());
    }

    @Test
    void refusesToMoveACorrectionToADayWithoutAStoredBalance() {
        DailyBalance day = storedDay(false);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(repository.findByDate(TARGET)).thenReturn(Optional.empty());
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correctionOf(day)));

        assertThatIllegalArgumentException().isThrownBy(() -> service.moveCorrection(DATE, 3L, TARGET));
        verify(correctionRepository, never()).save(any());
    }

    /** Both ends have to be open: a settled day neither gives a correction up nor takes one on. */
    @Test
    void refusesToMoveACorrectionOntoAReviewedDay() {
        DailyBalance day = storedDay(false);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(repository.findByDate(TARGET)).thenReturn(Optional.of(targetDay(true)));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correctionOf(day)));

        assertThatIllegalArgumentException().isThrownBy(() -> service.moveCorrection(DATE, 3L, TARGET));
        verify(correctionRepository, never()).save(any());
    }

    @Test
    void refusesToMoveACorrectionOffAReviewedDay() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(true)));

        assertThatIllegalArgumentException().isThrownBy(() -> service.moveCorrection(DATE, 3L, TARGET));
        verify(correctionRepository, never()).save(any());
    }

    /** Dropped back where it started: a state that already holds, so nothing is asked of the far day. */
    @Test
    void leavesACorrectionDroppedOnItsOwnDayWhereItIs() {
        DailyBalance day = storedDay(false);
        Correction correction = correctionOf(day, transactionOf(day, 7L));
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(correctionRepository.save(correction)).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.moveCorrection(DATE, 3L, DATE)).isPresent();
        assertThat(correction.getDailyBalance()).isSameAs(day);
    }

    @Test
    void movesNothingWhenTheDayHasNoStoredBalance() {
        when(repository.findByDate(DATE)).thenReturn(Optional.empty());

        assertThat(service.moveCorrection(DATE, 3L, TARGET)).isEmpty();
        verify(correctionRepository, never()).save(any());
    }

    /** Moving by id alone would let one day's drag carry another day's row off. */
    @Test
    void movesNothingWhenTheCorrectionBelongsToAnotherDay() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(false)));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correctionOf(otherDay())));

        assertThat(service.moveCorrection(DATE, 3L, TARGET)).isEmpty();
        verify(correctionRepository, never()).save(any());
    }

    /**
     * Brings a correction standing further on back onto the transaction it turns out to have been.
     * The day in the call is the correction's own -- the day it is being taken from -- and the day
     * it lands on is wherever the transaction sits, which is the earlier one here.
     */
    @Test
    void bringsACorrectionForwardOntoTheTransactionsOwnDay() {
        DailyBalance later = storedDay(false);
        DailyBalance today = otherDay();
        Transaction transaction = transactionOf(today, 7L, -22000);
        Correction correction = correctionOf(later);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(later));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(transactionRepository.findById(7L)).thenReturn(Optional.of(transaction));
        when(correctionRepository.save(correction)).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.claimTransaction(DATE, 3L, 7L)).isPresent();
        assertThat(correction.getDailyBalance()).isSameAs(today);
        assertThat(correction.getPairedTransactions()).containsExactly(transaction);
    }

    /** The projection's figure was an estimate of this transaction; the transaction is what happened. */
    @Test
    void takesTheTransactionsAmountWhenBringingACorrectionForward() {
        DailyBalance later = storedDay(false);
        DailyBalance today = otherDay();
        Correction correction = correctionOf(later);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(later));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(transactionRepository.findById(7L)).thenReturn(Optional.of(transactionOf(today, 7L, -22000)));
        when(correctionRepository.save(correction)).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.claimTransaction(DATE, 3L, 7L)).get()
                .satisfies(stored -> assertThat(stored.amount()).isEqualTo(-22000));
        assertThat(correction.getAmount()).isEqualTo(-22000);
    }

    /** Same rule as a drag: what it claims are its own day's rows, and they do not travel with it. */
    @Test
    void refusesToBringForwardACorrectionThatAlreadyReCategorisesTransactions() {
        DailyBalance later = storedDay(false);
        Correction correction = correctionOf(later, transactionOf(later, 9L));
        when(repository.findByDate(DATE)).thenReturn(Optional.of(later));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));

        assertThatIllegalArgumentException().isThrownBy(() -> service.claimTransaction(DATE, 3L, 7L));
        assertThat(correction.getDailyBalance()).isSameAs(later);
        verify(correctionRepository, never()).save(any());
    }

    @Test
    void refusesToBringACorrectionOntoAReviewedDay() {
        DailyBalance later = storedDay(false);
        DailyBalance settled = new DailyBalance(DATE.minusDays(1), 100, false, false, true);
        Correction correction = correctionOf(later);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(later));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correction));
        when(transactionRepository.findById(7L)).thenReturn(Optional.of(transactionOf(settled, 7L)));

        assertThatIllegalArgumentException().isThrownBy(() -> service.claimTransaction(DATE, 3L, 7L));
        assertThat(correction.getDailyBalance()).isSameAs(later);
        verify(correctionRepository, never()).save(any());
    }

    /** The correction is there and the transaction is not: the request is wrong, not the row missing. */
    @Test
    void refusesToBringACorrectionOntoATransactionThatIsNotThere() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(false)));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correctionOf(storedDay(false))));
        when(transactionRepository.findById(7L)).thenReturn(Optional.empty());

        assertThatIllegalArgumentException().isThrownBy(() -> service.claimTransaction(DATE, 3L, 7L));
        verify(correctionRepository, never()).save(any());
    }

    @Test
    void bringsNothingForwardWhenTheCorrectionBelongsToAnotherDay() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(false)));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correctionOf(otherDay())));

        assertThat(service.claimTransaction(DATE, 3L, 7L)).isEmpty();
        verify(correctionRepository, never()).save(any());
    }

    /** The day itself is left out: its own corrections are paired from the panel, not brought to it. */
    @Test
    void asksForTheCorrectionsOfTheDaysAfterThisOne() {
        when(correctionRepository.findUnclaimedFrom(any(), any())).thenReturn(List.of());

        service.findUpcomingCorrections(DATE, "Elelmiszer");

        verify(correctionRepository).findUnclaimedFrom("Elelmiszer", DATE.plusDays(1));
    }

    @Test
    void namesTheDayEachUpcomingCorrectionWouldBeBroughtFrom() {
        DailyBalance later = new DailyBalance(DATE.plusDays(13), 5000, false, true, false);
        when(correctionRepository.findUnclaimedFrom("Elelmiszer", DATE.plusDays(1)))
                .thenReturn(List.of(correctionOf(later)));

        assertThat(service.findUpcomingCorrections(DATE, "Elelmiszer")).containsExactly(
                new UpcomingCorrectionDto(null, DATE.plusDays(13), "Elelmiszer", "keszpenz", -500));
    }

    /** An unfiled transaction matches no category, so there is no question to put to the database. */
    @Test
    void asksForNothingWhenTheTransactionIsFiledUnderNothing() {
        assertThat(service.findUpcomingCorrections(DATE, null)).isEmpty();
        assertThat(service.findUpcomingCorrections(DATE, "  ")).isEmpty();

        verify(correctionRepository, never()).findUnclaimedFrom(any(), any());
    }

    /**
     * Every write to a correction, and the review tick, leave the days ahead worked out again --
     * each of them changes something a projected balance is made of. The recalculation itself is
     * {@code BalanceRecalculationService}'s, and tested there; what is asserted here is only that
     * it is asked for, once, by each of the writes that has to ask.
     */
    @Test
    void worksTheDaysAheadOutAgainAfterAddingACorrection() {
        when(repository.findByDate(DATE)).thenReturn(Optional.of(storedDay(false)));
        when(categoryRepository.findByName("Elelmiszer")).thenReturn(Optional.of(new Category("Elelmiszer")));
        when(correctionRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        service.addCorrection(DATE, NEW_CORRECTION);

        verify(recalculation).recalculate();
    }

    @Test
    void worksTheDaysAheadOutAgainAfterEditingACorrection() {
        DailyBalance day = storedDay(false);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correctionOf(day)));
        when(categoryRepository.findByName("Elelmiszer")).thenReturn(Optional.of(new Category("Elelmiszer")));
        when(correctionRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        service.updateCorrection(DATE, 3L, NEW_CORRECTION);

        verify(recalculation).recalculate();
    }

    @Test
    void worksTheDaysAheadOutAgainAfterMovingACorrection() {
        DailyBalance day = storedDay(false);
        DailyBalance target = new DailyBalance(DATE.plusDays(1), 4000, false, true, false);
        ReflectionTestUtils.setField(target, "id", 44L);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(repository.findByDate(DATE.plusDays(1))).thenReturn(Optional.of(target));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correctionOf(day)));
        when(correctionRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        service.moveCorrection(DATE, 3L, DATE.plusDays(1));

        verify(recalculation).recalculate();
    }

    @Test
    void worksTheDaysAheadOutAgainAfterDeletingACorrection() {
        DailyBalance day = storedDay(false);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(correctionRepository.findById(3L)).thenReturn(Optional.of(correctionOf(day)));

        assertThat(service.deleteCorrection(DATE, 3L)).isTrue();

        verify(recalculation).recalculate();
    }

    /**
     * A tick decides whether the week ending on that day may be sampled as history, so it can move
     * every projected day after it -- see {@code ExpectedMovement}.
     */
    @Test
    void worksTheDaysAheadOutAgainAfterADayIsReviewed() {
        DailyBalance day = new DailyBalance(DATE, 4818549, false, false, false);
        when(repository.findByDate(DATE)).thenReturn(Optional.of(day));
        when(repository.save(day)).thenAnswer(invocation -> invocation.getArgument(0));

        service.setReviewed(DATE, true);

        verify(recalculation).recalculate();
    }

    /** Nothing was written, so there is nothing to work out again. */
    @Test
    void worksNothingOutAgainWhenTheWriteFoundNothingToChange() {
        when(repository.findByDate(DATE)).thenReturn(Optional.empty());

        assertThat(service.setReviewed(DATE, true)).isEmpty();
        assertThat(service.deleteCorrection(DATE, 3L)).isFalse();
        assertThat(service.addCorrection(DATE, NEW_CORRECTION)).isEmpty();

        verify(recalculation, never()).recalculate();
    }
}
