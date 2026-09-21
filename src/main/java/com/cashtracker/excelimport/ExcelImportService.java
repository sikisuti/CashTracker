package com.cashtracker.excelimport;

import com.cashtracker.category.CategoryMatcher;
import com.cashtracker.dailybalance.BalanceRecalculationService;
import com.cashtracker.dailybalance.DailyBalance;
import com.cashtracker.dailybalance.DailyBalanceRepository;
import com.cashtracker.settings.MissingSettingException;
import com.cashtracker.settings.SettingsService;
import com.cashtracker.transaction.Transaction;
import com.cashtracker.transaction.TransactionFingerprint;
import com.cashtracker.transaction.TransactionRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.InputStream;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Stores the transactions read out of a bank .xlsx export.
 *
 * <p>The whole file is parsed before a single row is written, and the write itself is one
 * transaction: a file the parser rejects anywhere in it leaves the database exactly as it was,
 * rather than half imported.
 */
@Service
public class ExcelImportService {

    /**
     * The account an import takes its rows from, in the settings table. Declared here, not in the
     * settings package: the setting belongs to the feature that reads it.
     */
    static final String ACCOUNT_NUMBER_SETTING = "excel-import.account-number";

    private static final Logger log = LoggerFactory.getLogger(ExcelImportService.class);

    private final TransactionExcelParser parser;
    private final SettingsService settings;
    private final CategoryMatcher categoryMatcher;
    private final TransactionRepository transactionRepository;
    private final DailyBalanceRepository dailyBalanceRepository;
    private final BalanceRecalculationService recalculation;

    ExcelImportService(TransactionExcelParser parser, SettingsService settings, CategoryMatcher categoryMatcher,
            TransactionRepository transactionRepository, DailyBalanceRepository dailyBalanceRepository,
            BalanceRecalculationService recalculation) {
        this.parser = parser;
        this.settings = settings;
        this.categoryMatcher = categoryMatcher;
        this.transactionRepository = transactionRepository;
        this.dailyBalanceRepository = dailyBalanceRepository;
        this.recalculation = recalculation;
    }

    /**
     * Imports the rows of the export that are not stored already, and says how many it took and how
     * many it left. Re-importing a file, or one overlapping a file imported earlier, is the normal
     * way to use this rather than a mistake: the parser skips rows the bank has authorised but not
     * yet booked, and those come back with a booking date in a later export.
     *
     * <p>Taken a day at a time, because the day is the unit a row is recognised in: what the
     * database already holds for a day is read once for the whole of it, however many rows the file
     * files there, and so is the day itself.
     *
     * <p>An import that stored anything ends by working the unreviewed days out again
     * ({@link BalanceRecalculationService}), which is where the balances of the days it wrote to
     * come from. This stores movements and no balances -- that is all the export holds -- and the
     * recalculation adds them up from the last reviewed day forward, so a day the bank has booked
     * to stops carrying the figure it was once projected to have. Those rows also become the
     * history later projections are averaged over. A file every row of which was already held
     * changes neither, and so leaves the figures alone.
     */
    @Transactional
    public ExcelImportResult importTransactions(InputStream input) {
        List<ImportedRow> rows = parser.parse(input, accountNumber());
        Set<String> alreadyStored = storedBankIdsAmong(rows);
        // Read once for the whole file rather than per row: there are few rules, and they cannot
        // change while this transaction runs.
        CategoryMatcher.Rules rules = categoryMatcher.load();

        Set<LocalDate> importedDays = new HashSet<>();
        int imported = 0;
        int skipped = 0;

        for (Map.Entry<LocalDate, List<ImportedRow>> entry : byBookingDate(rows).entrySet()) {
            LocalDate date = entry.getKey();
            // Looked up once for the whole day, and null for a date the database holds no row for
            // yet -- such a day is created below, but only once a row of it is actually taken.
            DailyBalance day = dailyBalanceRepository.findByDate(date).orElse(null);
            Map<TransactionFingerprint, Integer> unclaimed = storedTransactionsOf(day);

            for (ImportedRow row : entry.getValue()) {
                // A row already held is recognised in two ways, the bank's identifier first. A file
                // may also list the same transaction twice, and the rows written so far in this
                // transaction are not necessarily visible to a query, so what has been taken is
                // tracked here rather than asked for again.
                if (row.bankId() != null && !alreadyStored.add(row.bankId())) {
                    skipped++;
                    continue;
                }

                // Then, and only for the rows the identifier answered nothing for, the fields
                // themselves -- which is all there is to go on for a transaction stored without one.
                if (claim(unclaimed, fingerprintOf(row))) {
                    skipped++;
                    continue;
                }

                if (day == null) {
                    day = createDay(date);
                }
                transactionRepository.save(new Transaction(
                        day,
                        row.type(),
                        row.transactionDateTime(),
                        row.amount(),
                        row.accountNumber(),
                        row.owner(),
                        row.comment(),
                        // Filed by the app's own matching rules -- not by the export's "Tranzakció
                        // kategória", which is the bank's vocabulary and not this app's. The comment is
                        // searched first and the counterparty's name after it, so the name files only
                        // the rows the comment left unfiled. A row neither matches stays uncategorised,
                        // to be filed by hand from the day panel.
                        rules.firstMatch(row.comment(), row.owner()),
                        row.bankId()));
                imported++;
                importedDays.add(date);
            }
        }

        if (!importedDays.isEmpty()) {
            settleDaysUpTo(importedDays.stream().max(Comparator.naturalOrder()).orElseThrow());
            // After the days are settled, so the walk starts where the projection now does rather
            // than at a day this import has just made an account of what happened.
            recalculation.recalculate();
        }

        log.info("Imported {} transactions over {} days, skipped {} already stored",
                imported, importedDays.size(), skipped);
        return new ExcelImportResult(imported, skipped);
    }

    /**
     * The file's rows under the day each one will be filed on, the days in the order they first
     * appear in the file and the rows within a day in the order the file lists them.
     */
    private static Map<LocalDate, List<ImportedRow>> byBookingDate(List<ImportedRow> rows) {
        return rows.stream().collect(
                Collectors.groupingBy(ImportedRow::date, LinkedHashMap::new, Collectors.toList()));
    }

    /**
     * Clears the predicted flag from every day up to and including the last one imported into.
     *
     * <p>An export is the bank's account of what actually happened, so once it books a transaction
     * to a date, no day up to that date is a projection any longer -- not the days the import wrote
     * to, and not the ones between and before them that it had nothing to say about. Days after it
     * are left alone: those are still the future as far as the bank is concerned.
     *
     * <p>Nothing here works a balance out. What changes is that the figure stops being labelled a
     * projection and the day becomes one to review; the figure itself is the recalculation's to
     * work out from the transactions, at the end of the import.
     *
     * <p>Only called when something was imported. A file whose rows are all stored already settles
     * nothing, because whichever import first took those rows settled their days then.
     */
    private void settleDaysUpTo(LocalDate lastImported) {
        List<DailyBalance> projected =
                dailyBalanceRepository.findByPredictedTrueAndDateLessThan(lastImported.plusDays(1));
        if (projected.isEmpty()) {
            return;
        }

        projected.forEach(day -> day.setPredicted(false));
        dailyBalanceRepository.saveAll(projected);
        log.info("Settled {} day(s) that were still predicted up to {}", projected.size(), lastImported);
    }

    /**
     * The bank identifiers from this file that the database already holds, as a set the import then
     * goes on to add to as it takes rows.
     *
     * <p>Rows with no identifier are left out of the question entirely: nothing about them says
     * whether they are the same transaction as one already stored. What answers for those, and for
     * the transactions stored before this column existed, is the fingerprint check below.
     */
    private Set<String> storedBankIdsAmong(List<ImportedRow> rows) {
        Set<String> inFile = rows.stream()
                .map(ImportedRow::bankId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());

        return inFile.isEmpty()
                ? new HashSet<>()
                : new HashSet<>(transactionRepository.findStoredBankIds(inFile));
    }

    /**
     * What one day already holds, as a count of the transactions sharing each fingerprint -- the
     * second duplicate check, for the rows the bank identifier left unanswered. That is every row
     * whose counterpart was stored by the CashCounter import or before the identifier column
     * existed, since a comparison of identifiers can say nothing at all about those.
     *
     * <p>Counted rather than merely listed so that a stored transaction answers for at most one row
     * of the file: a day can hold two transactions alike in every one of these fields -- two charges
     * booked together at the same second, say -- and were the file to bring both while the database
     * held one, taking the fingerprint as a yes-or-no would drop the other for good.
     *
     * <p>Nothing this import writes is added to it: two rows of one file alike in every field are
     * two transactions, told apart by the identifiers the check above has already had from them.
     */
    private Map<TransactionFingerprint, Integer> storedTransactionsOf(DailyBalance day) {
        Map<TransactionFingerprint, Integer> counts = new HashMap<>();
        if (day == null) {
            // A date the database holds no day for holds no transactions either.
            return counts;
        }

        for (TransactionFingerprint stored : transactionRepository.findFingerprintsByDailyBalanceId(day.getId())) {
            counts.merge(stored, 1, Integer::sum);
        }
        return counts;
    }

    /**
     * Takes one of the day's stored transactions as the one this row is, and says whether there was
     * one left to take. A fingerprint an earlier row of the file has claimed is gone, so the next
     * row alike in every field is taken as a transaction of its own.
     */
    private static boolean claim(Map<TransactionFingerprint, Integer> unclaimed, TransactionFingerprint row) {
        Integer left = unclaimed.get(row);
        if (left == null) {
            return false;
        }

        if (left == 1) {
            unclaimed.remove(row);
        } else {
            unclaimed.put(row, left - 1);
        }
        return true;
    }

    private static TransactionFingerprint fingerprintOf(ImportedRow row) {
        return new TransactionFingerprint(
                row.owner(), row.comment(), row.transactionDateTime(), row.amount());
    }

    /**
     * The day an imported transaction hangs off, for a date the database holds no row for yet.
     *
     * <p>A created day is <em>not</em> predicted. Predicted marks a day the app projected -- a
     * future one, with nothing in it to check; a day the bank has booked transactions to is one
     * that happened, so it is a settled day and reviewable like any other. Its balance is the last
     * known one carried forward, the export listing movements and not balances -- a starting figure
     * the recalculation at the end of the import replaces with the sum of what was booked. And
     * {@code balanceSetManually} stays false to say the figure is not one anybody typed in.
     */
    private DailyBalance createDay(LocalDate date) {
        return dailyBalanceRepository.save(new DailyBalance(
                date, lastKnownBalanceBefore(date), false, false, false));
    }

    /**
     * The configured account, or a rejected import saying so. Without it there is no telling our
     * own rows from the other accounts an export may list, and taking the lot would be worse than
     * taking none.
     */
    private String accountNumber() {
        try {
            return settings.require(ACCOUNT_NUMBER_SETTING);
        } catch (MissingSettingException exception) {
            throw new ExcelImportException(
                    "Nincs beállítva a saját számlaszám, így az import nem futtatható.", exception);
        }
    }

    private long lastKnownBalanceBefore(LocalDate date) {
        return dailyBalanceRepository.findFirstByDateLessThanOrderByDateDesc(date)
                .map(DailyBalance::getBalance)
                .orElse(0L);
    }
}
