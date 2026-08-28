package com.cashtracker.excelimport;

import com.cashtracker.dailybalance.DailyBalance;
import com.cashtracker.dailybalance.DailyBalanceRepository;
import com.cashtracker.settings.MissingSettingException;
import com.cashtracker.settings.SettingsService;
import com.cashtracker.transaction.Transaction;
import com.cashtracker.transaction.TransactionRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class ExcelImportServiceTest {

    @Mock
    private TransactionExcelParser parser;

    @Mock
    private SettingsService settings;

    @Mock
    private TransactionRepository transactionRepository;

    @Mock
    private DailyBalanceRepository dailyBalanceRepository;

    @InjectMocks
    private ExcelImportService service;

    private static final LocalDate DATE = LocalDate.of(2026, 8, 27);

    private static final String OUR_ACCOUNT = "1177353504210012";

    private static final ImportedRow ROW = row("2026082508400019522");

    private static ImportedRow row(String bankId) {
        return onDate(DATE, bankId);
    }

    private static ImportedRow onDate(LocalDate date, String bankId) {
        return new ImportedRow("1177053204210012", "SARKI PÉKSÉG", "VÁSÁRLÁS KÁRTYÁVAL", "kenyér",
                LocalDateTime.of(2026, 8, 25, 8, 40, 27), date, -2363, bankId);
    }

    @Test
    void takesTheAccountToImportFromTheSettingsTable() {
        configured();
        when(parser.parse(any(), any())).thenReturn(List.of());

        service.importTransactions(input());

        verify(parser).parse(any(), eq(OUR_ACCOUNT));
    }

    @Test
    void refusesToImportAtAllWhenNoAccountIsConfigured() {
        when(settings.require(ExcelImportService.ACCOUNT_NUMBER_SETTING))
                .thenThrow(new MissingSettingException(ExcelImportService.ACCOUNT_NUMBER_SETTING));

        assertThatExceptionOfType(ExcelImportException.class)
                .isThrownBy(() -> service.importTransactions(input()))
                .withMessageContaining("számlaszám");

        verify(parser, never()).parse(any(), any());
        verify(transactionRepository, never()).save(any());
    }

    @Test
    void storesEveryParsedRowAgainstItsBookingDay() {
        DailyBalance day = new DailyBalance(DATE, 4818549, false, false, false);
        configured();
        when(parser.parse(any(), any())).thenReturn(List.of(ROW));
        when(dailyBalanceRepository.findByDate(DATE)).thenReturn(Optional.of(day));

        assertThat(service.importTransactions(input())).isEqualTo(new ExcelImportResult(1, 0));

        Transaction stored = savedTransaction();
        assertThat(stored.getDailyBalance()).isSameAs(day);
        assertThat(stored.getType()).isEqualTo("VÁSÁRLÁS KÁRTYÁVAL");
        assertThat(stored.getTransactionDateTime()).isEqualTo(LocalDateTime.of(2026, 8, 25, 8, 40, 27));
        assertThat(stored.getAmount()).isEqualTo(-2363);
        assertThat(stored.getAccountNumber()).isEqualTo("1177053204210012");
        assertThat(stored.getOwner()).isEqualTo("SARKI PÉKSÉG");
        assertThat(stored.getComment()).isEqualTo("kenyér");
    }

    @Test
    void leavesImportedTransactionsUncategorised() {
        configured();
        when(parser.parse(any(), any())).thenReturn(List.of(ROW));
        when(dailyBalanceRepository.findByDate(DATE))
                .thenReturn(Optional.of(new DailyBalance(DATE, 4818549, false, false, false)));

        service.importTransactions(input());

        assertThat(savedTransaction().getCategory()).isNull();
    }

    @Test
    void looksTheDayUpOnceHoweverManyOfItsTransactionsTheFileHolds() {
        configured();
        // Three different transactions, not the same one thrice -- a repeat would be skipped.
        when(parser.parse(any(), any())).thenReturn(List.of(row("a"), row("b"), row("c")));
        when(dailyBalanceRepository.findByDate(DATE))
                .thenReturn(Optional.of(new DailyBalance(DATE, 4818549, false, false, false)));

        assertThat(service.importTransactions(input())).isEqualTo(new ExcelImportResult(3, 0));

        verify(dailyBalanceRepository).findByDate(DATE);
        verify(transactionRepository, org.mockito.Mockito.times(3)).save(any());
    }

    @Test
    void createsAMissingDayCarryingTheLastKnownBalanceForward() {
        configured();
        when(parser.parse(any(), any())).thenReturn(List.of(ROW));
        when(dailyBalanceRepository.findByDate(DATE)).thenReturn(Optional.empty());
        when(dailyBalanceRepository.findFirstByDateLessThanOrderByDateDesc(DATE))
                .thenReturn(Optional.of(new DailyBalance(DATE.minusDays(1), 4818549, true, false, true)));
        when(dailyBalanceRepository.save(any())).thenAnswer(call -> call.getArgument(0));

        service.importTransactions(input());

        ArgumentCaptor<DailyBalance> created = ArgumentCaptor.forClass(DailyBalance.class);
        verify(dailyBalanceRepository).save(created.capture());
        assertThat(created.getValue().getDate()).isEqualTo(DATE);
        assertThat(created.getValue().getBalance()).isEqualTo(4818549);
        assertThat(created.getValue().isBalanceSetManually()).isFalse();
        assertThat(created.getValue().isReviewed()).isFalse();
        // Not predicted: the bank has booked these transactions, so the day happened and is one
        // to review -- predicted is for days the app projected ahead.
        assertThat(created.getValue().isPredicted()).isFalse();
    }

    @Test
    void startsAnEntirelyEmptyDatabaseFromZeroRatherThanFailing() {
        configured();
        when(parser.parse(any(), any())).thenReturn(List.of(ROW));
        when(dailyBalanceRepository.findByDate(DATE)).thenReturn(Optional.empty());
        when(dailyBalanceRepository.findFirstByDateLessThanOrderByDateDesc(DATE)).thenReturn(Optional.empty());
        when(dailyBalanceRepository.save(any())).thenAnswer(call -> call.getArgument(0));

        service.importTransactions(input());

        ArgumentCaptor<DailyBalance> created = ArgumentCaptor.forClass(DailyBalance.class);
        verify(dailyBalanceRepository).save(created.capture());
        assertThat(created.getValue().getBalance()).isZero();
    }

    @Test
    void settlesEveryDayStillPredictedUpToTheLastOneImportedInto() {
        configured();
        when(parser.parse(any(), any())).thenReturn(List.of(ROW));
        when(dailyBalanceRepository.findByDate(DATE))
                .thenReturn(Optional.of(new DailyBalance(DATE, 4818549, false, false, false)));
        DailyBalance earlier = new DailyBalance(DATE.minusDays(2), 100, false, true, false);
        DailyBalance justBefore = new DailyBalance(DATE.minusDays(1), 200, false, true, false);
        when(dailyBalanceRepository.findByPredictedTrueAndDateLessThan(DATE.plusDays(1)))
                .thenReturn(List.of(earlier, justBefore));

        service.importTransactions(input());

        assertThat(earlier.isPredicted()).isFalse();
        assertThat(justBefore.isPredicted()).isFalse();
        verify(dailyBalanceRepository).saveAll(List.of(earlier, justBefore));
    }

    @Test
    void asksAboutPredictedDaysWithAnExclusiveBoundOneDayPastTheLastImported() {
        configured();
        // Two days written to; the later one is what everything before it is settled up to.
        when(parser.parse(any(), any())).thenReturn(List.of(row("a"), onDate(DATE.plusDays(3), "b")));
        when(dailyBalanceRepository.findByDate(any()))
                .thenAnswer(call -> Optional.of(new DailyBalance(call.getArgument(0), 1, false, false, false)));
        when(dailyBalanceRepository.findByPredictedTrueAndDateLessThan(any())).thenReturn(List.of());

        service.importTransactions(input());

        // The day after the last imported one: days after it are still the future, and an exclusive
        // bound is the only one that is right however SQLite renders the date parameter.
        verify(dailyBalanceRepository).findByPredictedTrueAndDateLessThan(DATE.plusDays(4));
    }

    @Test
    void settlesNothingWhenTheFileBroughtNothingNew() {
        configured();
        when(parser.parse(any(), any())).thenReturn(List.of(ROW));
        when(transactionRepository.findStoredBankIds(any()))
                .thenReturn(Set.of("2026082508400019522"));

        service.importTransactions(input());

        // Whichever import first took those rows settled their days then; there is nothing left to do.
        verify(dailyBalanceRepository, never()).findByPredictedTrueAndDateLessThan(any());
        verify(dailyBalanceRepository, never()).saveAll(any());
    }

    @Test
    void leavesAloneARowWhoseBankIdentifierIsAlreadyStored() {
        configured();
        when(parser.parse(any(), any())).thenReturn(List.of(row("már itt van"), row("új")));
        when(transactionRepository.findStoredBankIds(any())).thenReturn(Set.of("már itt van"));
        when(dailyBalanceRepository.findByDate(DATE))
                .thenReturn(Optional.of(new DailyBalance(DATE, 4818549, false, false, false)));

        assertThat(service.importTransactions(input())).isEqualTo(new ExcelImportResult(1, 1));

        assertThat(savedTransaction().getBankId()).isEqualTo("új");
    }

    @Test
    void storesTheBankIdentifierSoALaterImportCanRecogniseTheRow() {
        configured();
        when(parser.parse(any(), any())).thenReturn(List.of(ROW));
        when(dailyBalanceRepository.findByDate(DATE))
                .thenReturn(Optional.of(new DailyBalance(DATE, 4818549, false, false, false)));

        service.importTransactions(input());

        assertThat(savedTransaction().getBankId()).isEqualTo("2026082508400019522");
    }

    @Test
    void takesARowWithNoBankIdentifierEvenThoughItCannotBeRecognisedAgain() {
        configured();
        when(parser.parse(any(), any())).thenReturn(List.of(row(null)));
        when(dailyBalanceRepository.findByDate(DATE))
                .thenReturn(Optional.of(new DailyBalance(DATE, 4818549, false, false, false)));

        assertThat(service.importTransactions(input())).isEqualTo(new ExcelImportResult(1, 0));

        // Nothing to ask about: a row with no identifier can match nothing already stored, which is
        // what keeps transactions from before the column existed out of the comparison.
        verify(transactionRepository, never()).findStoredBankIds(any());
        assertThat(savedTransaction().getBankId()).isNull();
    }

    @Test
    void takesOnlyOneOfATransactionTheSameFileListsTwice() {
        configured();
        when(parser.parse(any(), any())).thenReturn(List.of(row("kétszer"), row("kétszer")));
        when(dailyBalanceRepository.findByDate(DATE))
                .thenReturn(Optional.of(new DailyBalance(DATE, 4818549, false, false, false)));

        assertThat(service.importTransactions(input())).isEqualTo(new ExcelImportResult(1, 1));
    }

    @Test
    void writesNothingForAFileWhoseRowsAreAllStoredAlready() {
        configured();
        when(parser.parse(any(), any())).thenReturn(List.of(ROW));
        when(transactionRepository.findStoredBankIds(any()))
                .thenReturn(Set.of("2026082508400019522"));

        assertThat(service.importTransactions(input())).isEqualTo(new ExcelImportResult(0, 1));

        verify(transactionRepository, never()).save(any());
        verify(dailyBalanceRepository, never()).save(any());
    }

    @Test
    void writesNothingForAFileWithNoImportableRows() {
        configured();
        when(parser.parse(any(), any())).thenReturn(List.of());

        assertThat(service.importTransactions(input())).isEqualTo(new ExcelImportResult(0, 0));

        verify(transactionRepository, never()).save(any());
        verify(dailyBalanceRepository, never()).save(any());
    }

    private void configured() {
        when(settings.require(ExcelImportService.ACCOUNT_NUMBER_SETTING)).thenReturn(OUR_ACCOUNT);
    }

    private Transaction savedTransaction() {
        ArgumentCaptor<Transaction> saved = ArgumentCaptor.forClass(Transaction.class);
        verify(transactionRepository).save(saved.capture());
        return saved.getValue();
    }

    /** The parser is mocked, so what the stream holds never matters -- only that there is one. */
    private static InputStream input() {
        return new ByteArrayInputStream(new byte[0]);
    }
}
