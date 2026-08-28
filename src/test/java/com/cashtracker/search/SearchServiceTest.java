package com.cashtracker.search;

import com.cashtracker.category.Category;
import com.cashtracker.correction.Correction;
import com.cashtracker.correction.CorrectionRepository;
import com.cashtracker.dailybalance.DailyBalance;
import com.cashtracker.transaction.Transaction;
import com.cashtracker.transaction.TransactionRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class SearchServiceTest {

    private static final Category GROCERIES = category(1L, "Bevásárlás");

    @Mock
    private TransactionRepository transactions;

    @Mock
    private CorrectionRepository corrections;

    @InjectMocks
    private SearchService service;

    /**
     * Both tables are read on every search, so both are stubbed; a test that cares about only one
     * of them says what is in that one and leaves the other empty.
     */
    @BeforeEach
    void bothTablesAreEmptyUnlessSaidOtherwise() {
        lenient().when(transactions.findAllWithDayAndCategory()).thenReturn(List.of());
        lenient().when(corrections.findAllWithDayAndCategory()).thenReturn(List.of());
    }

    @Test
    void findsTransactionsByComment() {
        given(transaction(1L, "2026-08-25", "10:00", "6207387929 ALDI 32.SZ.", "ALDI Magyarország"),
                transaction(2L, "2026-08-24", "10:00", "SARKI PÉKSÉG", "Pékség Kft."));

        assertThat(service.find("aldi")).extracting(SearchHitDto::id).containsExactly(1L);
    }

    @Test
    void findsTransactionsByOwnerToo() {
        // The comment is the bank's own reference and says nothing; the owner is the only word one
        // would ever remember about the payment.
        given(transaction(1L, "2026-08-25", "10:00", "TR/2026/88213", "Vodafone Magyarország Zrt."));

        assertThat(service.find("vodafone")).extracting(SearchHitDto::id).containsExactly(1L);
    }

    @Test
    void findsCorrectionsByComment() {
        givenCorrections(correction(5L, "2026-08-25", "Készpénzfelvét szétosztása"));

        assertThat(service.find("készpénz")).extracting(SearchHitDto::kind)
                .containsExactly(SearchHitKind.CORRECTION);
    }

    @Test
    void matchesWhateverCaseEitherSideIsWrittenIn() {
        // SQLite would fold neither of these: its own case folding is ASCII-only, which is why the
        // filtering happens in Java at all.
        given(transaction(1L, "2026-08-25", "10:00", "ÉLELMISZER BOLT", "Bolt Kft."));

        assertThat(service.find("élelmiszer")).hasSize(1);
        assertThat(service.find("ÉlElMiSzEr")).hasSize(1);
    }

    @Test
    void matchesTextAnywhereInTheField() {
        given(transaction(1L, "2026-08-25", "10:00", "2026.08.25 6207387929 ALDI 32.SZ.", "Bolt"));

        assertThat(service.find("7929 aldi")).hasSize(1);
    }

    @Test
    void listsBothKindsTogetherNewestDayFirst() {
        given(transaction(1L, "2026-08-20", "10:00", "ALDI bevásárlás", "Bolt"),
                transaction(2L, "2026-08-26", "10:00", "ALDI bevásárlás", "Bolt"));
        givenCorrections(correction(5L, "2026-08-23", "ALDI szétosztás"));

        assertThat(service.find("aldi")).extracting(SearchHitDto::date).containsExactly(
                LocalDate.of(2026, 8, 26), LocalDate.of(2026, 8, 23), LocalDate.of(2026, 8, 20));
    }

    @Test
    void ordersOneDaysHitsByTheLatestKnownTime() {
        given(transaction(1L, "2026-08-25", "08:00", "ALDI reggel", "Bolt"),
                transaction(2L, "2026-08-25", "17:30", "ALDI délután", "Bolt"),
                transaction(3L, "2026-08-25", null, "ALDI idő nélkül", "Bolt"));
        // A correction is an adjustment to a day, not an event at a time, so it goes with the rows
        // that have no time rather than ahead of the ones that have.
        givenCorrections(correction(5L, "2026-08-25", "ALDI szétosztás"));

        assertThat(service.find("aldi")).extracting(SearchHitDto::id).containsExactly(2L, 1L, 3L, 5L);
    }

    @Test
    void tellsTheTwoKindsApartAndFillsInWhatEachHas() {
        given(transaction(1L, "2026-08-25", "10:00", "ALDI 32.SZ.", "ALDI Magyarország"));
        givenCorrections(correction(5L, "2026-08-25", "ALDI szétosztás"));

        List<SearchHitDto> hits = service.find("aldi");

        assertThat(hits.get(0)).isEqualTo(new SearchHitDto(SearchHitKind.TRANSACTION, 1L,
                LocalDate.of(2026, 8, 25), LocalDateTime.of(2026, 8, 25, 10, 0), -3000L,
                "Bevásárlás", "ALDI 32.SZ.", "ALDI Magyarország"));
        // A correction has no counterparty, so the field is absent rather than blank.
        assertThat(hits.get(1)).isEqualTo(new SearchHitDto(SearchHitKind.CORRECTION, 5L,
                LocalDate.of(2026, 8, 25), null, -1500L, "Bevásárlás", "ALDI szétosztás", null));
    }

    @Test
    void reportsATransactionNoCategoryHasBeenWorkedOutFor() {
        Transaction uncategorised =
                transaction(1L, "2026-08-25", "10:00", "ALDI 32.SZ.", "Bolt", null);
        given(uncategorised);

        assertThat(service.find("aldi")).singleElement()
                .extracting(SearchHitDto::category).isNull();
    }

    @Test
    void answersABlankSearchWithNothingRatherThanEverything() {
        assertThat(service.find("   ")).isEmpty();
        assertThat(service.find("")).isEmpty();
        assertThat(service.find(null)).isEmpty();
        verify(transactions, never()).findAllWithDayAndCategory();
        verify(corrections, never()).findAllWithDayAndCategory();
    }

    @Test
    void ignoresSpaceAroundTheSearchedText() {
        given(transaction(1L, "2026-08-25", "10:00", "ALDI 32.SZ.", "Bolt"));

        assertThat(service.find("  aldi  ")).hasSize(1);
    }

    private void given(Transaction... stored) {
        when(transactions.findAllWithDayAndCategory()).thenReturn(List.of(stored));
    }

    private void givenCorrections(Correction... stored) {
        when(corrections.findAllWithDayAndCategory()).thenReturn(List.of(stored));
    }

    private static Category category(long id, String name) {
        Category category = new Category(name);
        ReflectionTestUtils.setField(category, "id", id);
        return category;
    }

    private static DailyBalance day(String date) {
        return new DailyBalance(LocalDate.parse(date), 1000L, false, false, false);
    }

    private static Transaction transaction(long id, String date, String time, String comment,
            String owner) {
        return transaction(id, date, time, comment, owner, GROCERIES);
    }

    private static Transaction transaction(long id, String date, String time, String comment,
            String owner, Category category) {
        LocalDateTime at = time == null ? null : LocalDateTime.parse(date + "T" + time);
        Transaction transaction = new Transaction(day(date), "Kártyás vásárlás", at, -3000L,
                "12345678-12345678", owner, comment, category);
        ReflectionTestUtils.setField(transaction, "id", id);
        return transaction;
    }

    private static Correction correction(long id, String date, String comment) {
        Correction correction =
                new Correction(day(date), GROCERIES, comment, -1500L, false, List.of());
        ReflectionTestUtils.setField(correction, "id", id);
        return correction;
    }
}
