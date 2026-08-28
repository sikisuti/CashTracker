package com.cashtracker.excelimport;

import com.cashtracker.category.CategoryMatcher;
import com.cashtracker.dailybalance.DailyBalance;
import com.cashtracker.dailybalance.DailyBalanceRepository;
import com.cashtracker.settings.MissingSettingException;
import com.cashtracker.settings.SettingsService;
import com.cashtracker.transaction.Transaction;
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

    ExcelImportService(TransactionExcelParser parser, SettingsService settings, CategoryMatcher categoryMatcher,
            TransactionRepository transactionRepository, DailyBalanceRepository dailyBalanceRepository) {
        this.parser = parser;
        this.settings = settings;
        this.categoryMatcher = categoryMatcher;
        this.transactionRepository = transactionRepository;
        this.dailyBalanceRepository = dailyBalanceRepository;
    }

    /**
     * Imports the rows of the export that are not stored already, and says how many it took and how
     * many it left. Re-importing a file, or one overlapping a file imported earlier, is the normal
     * way to use this rather than a mistake: the parser skips rows the bank has authorised but not
     * yet booked, and those come back with a booking date in a later export.
     */
    @Transactional
    public ExcelImportResult importTransactions(InputStream input) {
        List<ImportedRow> rows = parser.parse(input, accountNumber());
        Set<String> alreadyStored = storedBankIdsAmong(rows);
        // Read once for the whole file rather than per row: there are few rules, and they cannot
        // change while this transaction runs.
        CategoryMatcher.Rules rules = categoryMatcher.load();

        // One lookup per day rather than per row: an export is a handful of days holding many
        // transactions each, and a day created for the first of them has to be reused by the rest.
        Map<LocalDate, DailyBalance> days = new HashMap<>();
        int imported = 0;
        int skipped = 0;

        for (ImportedRow row : rows) {
            // A file may list the same transaction twice, and the rows written so far in this
            // transaction are not necessarily visible to a query, so what has been taken is tracked
            // here rather than asked for again.
            if (row.bankId() != null && !alreadyStored.add(row.bankId())) {
                skipped++;
                continue;
            }

            DailyBalance day = days.computeIfAbsent(row.date(), this::dayFor);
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
        }

        days.keySet().stream().max(Comparator.naturalOrder()).ifPresent(this::settleDaysUpTo);

        log.info("Imported {} transactions over {} days, skipped {} already stored",
                imported, days.size(), skipped);
        return new ExcelImportResult(imported, skipped);
    }

    /**
     * Clears the predicted flag from every day up to and including the last one imported into.
     *
     * <p>An export is the bank's account of what actually happened, so once it books a transaction
     * to a date, no day up to that date is a projection any longer -- not the days the import wrote
     * to, and not the ones between and before them that it had nothing to say about. Days after it
     * are left alone: those are still the future as far as the bank is concerned.
     *
     * <p>A settled day keeps whatever balance it was projected to have. Nothing here works one out;
     * what changes is that the figure stops being labelled a projection and the day becomes one to
     * review.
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
     * <p>Rows with no identifier are left out of the question entirely, and so are never recognised
     * as duplicates: nothing about them says whether they are the same transaction as one already
     * stored. That is also what keeps everything imported before this column existed, and everything
     * from the CashCounter import, out of the comparison.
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

    /**
     * The day an imported transaction hangs off, creating it when the database holds no row for
     * that date yet.
     *
     * <p>A created day is <em>not</em> predicted. Predicted marks a day the app projected -- a
     * future one, with nothing in it to check; a day the bank has booked transactions to is one
     * that happened, so it is a settled day and reviewable like any other. Its balance is the last
     * known one carried forward, because the export lists movements and not balances, and
     * {@code balanceSetManually} stays false to say that figure is not one anybody typed in.
     */
    private DailyBalance dayFor(LocalDate date) {
        return dailyBalanceRepository.findByDate(date)
                .orElseGet(() -> dailyBalanceRepository.save(new DailyBalance(
                        date, lastKnownBalanceBefore(date), false, false, false)));
    }

    private long lastKnownBalanceBefore(LocalDate date) {
        return dailyBalanceRepository.findFirstByDateLessThanOrderByDateDesc(date)
                .map(DailyBalance::getBalance)
                .orElse(0L);
    }
}
