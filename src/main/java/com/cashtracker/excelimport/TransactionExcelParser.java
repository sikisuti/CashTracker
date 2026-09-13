package com.cashtracker.excelimport;

import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Reads the bank's .xlsx transaction export into {@link ImportedRow}s.
 *
 * <p>The export is not a bare table: the rows above the data describe the query that produced it
 * (account numbers, date range, filters), and the transactions start under a header on sheet row
 * 15. That header is checked before anything is read, so a file of the wrong shape is rejected as a
 * whole rather than quietly importing nothing.
 *
 * <p>Rows are then read from under the header down to the first empty one. Two kinds are skipped
 * rather than rejected, because a normal export is full of both: rows booked against another
 * account, and rows with no booking date -- transactions the bank has authorised but not yet
 * booked, which turn up again with a date in a later export. Everything else has to map completely;
 * a row that does not is an error, since it means the file is not the export this parser knows.
 *
 * <p>Which account "our own" is comes in per call rather than being held here: it is configured in
 * the settings table, and reading it is the caller's transaction, not the parser's.
 */
@Component
class TransactionExcelParser {

    /** 0-based; sheet row 15, the one the user sees. */
    private static final int HEADER_ROW = 14;

    private static final int ACCOUNT_NUMBER = 0;
    private static final int COUNTERPARTY_ACCOUNT_NUMBER = 1;
    private static final int COUNTERPARTY_NAME = 2;
    private static final int TYPE = 3;
    private static final int COMMENT = 4;
    private static final int BANK_ID = 6;
    private static final int TRANSACTION_DATETIME = 7;
    private static final int BOOKING_DATE = 8;
    private static final int AMOUNT = 9;

    /**
     * The header label of every column the import reads, at the position it is read from. Checking
     * the positions and not merely the presence of the labels is the point: the mapping below is by
     * column index, so a reordered export must not be imported as if nothing had moved.
     */
    private static final Map<Integer, String> EXPECTED_HEADERS = new LinkedHashMap<>();

    static {
        EXPECTED_HEADERS.put(ACCOUNT_NUMBER, "Számlaszám");
        EXPECTED_HEADERS.put(COUNTERPARTY_ACCOUNT_NUMBER, "Ellenoldali számlaszám");
        EXPECTED_HEADERS.put(COUNTERPARTY_NAME, "Ellenoldali név");
        EXPECTED_HEADERS.put(TYPE, "Forgalom típusa");
        EXPECTED_HEADERS.put(COMMENT, "Közlemény");
        EXPECTED_HEADERS.put(BANK_ID, "Banki azonosító");
        EXPECTED_HEADERS.put(TRANSACTION_DATETIME, "Tranzakció időpontja");
        EXPECTED_HEADERS.put(BOOKING_DATE, "Könyvelés dátuma");
        EXPECTED_HEADERS.put(AMOUNT, "Összeg");
    }

    /** Every column a row is read from, so "is this row empty?" asks about exactly those. */
    private static final List<Integer> READ_COLUMNS = List.copyOf(EXPECTED_HEADERS.keySet());

    /**
     * @param accountNumber the account whose rows are taken; every row booked against another is
     *        skipped.
     */
    List<ImportedRow> parse(InputStream input, String accountNumber) {
        try (Workbook workbook = new XSSFWorkbook(input)) {
            if (workbook.getNumberOfSheets() == 0) {
                throw new ExcelImportException("A munkafüzet egyetlen munkalapot sem tartalmaz.");
            }

            Sheet sheet = workbook.getSheetAt(0);
            verifyHeader(sheet);
            return readRows(sheet, accountNumber);
        } catch (ExcelImportException exception) {
            throw exception;
        } catch (IOException | RuntimeException exception) {
            // Anything POI throws on a file that is not the workbook we expect -- a renamed .csv, a
            // corrupt zip, an .xls -- reads the same way to the user, so it is reported the same way.
            throw new ExcelImportException("A fájl nem olvasható .xlsx munkafüzetként.", exception);
        }
    }

    private static void verifyHeader(Sheet sheet) {
        Row header = sheet.getRow(HEADER_ROW);
        if (header == null) {
            throw headerMissing();
        }

        for (Map.Entry<Integer, String> expected : EXPECTED_HEADERS.entrySet()) {
            if (!expected.getValue().equals(text(header, expected.getKey()))) {
                throw headerMissing();
            }
        }
    }

    private static ExcelImportException headerMissing() {
        return new ExcelImportException("A fájl " + (HEADER_ROW + 1)
                + ". sorában nem található a várt fejléc "
                + "(Számlaszám, Ellenoldali számlaszám, …).");
    }

    private static List<ImportedRow> readRows(Sheet sheet, String accountNumber) {
        List<ImportedRow> rows = new ArrayList<>();

        for (int index = HEADER_ROW + 1; index <= sheet.getLastRowNum(); index++) {
            Row row = sheet.getRow(index);
            if (row == null || isEmpty(row)) {
                break;
            }

            if (!accountNumber.equals(text(row, ACCOUNT_NUMBER)) || text(row, BOOKING_DATE) == null) {
                continue;
            }

            rows.add(map(row));
        }

        return rows;
    }

    private static boolean isEmpty(Row row) {
        return READ_COLUMNS.stream().allMatch(column -> text(row, column) == null);
    }

    private static ImportedRow map(Row row) {
        return new ImportedRow(
                // Optional, both of them: a card purchase has no counterparty account number, and
                // plenty of rows carry no comment at all. Both columns are NOT NULL in the schema,
                // so "not given" is stored as the empty string -- and an empty comment simply files
                // nothing, leaving the counterparty's name to decide the row's category.
                textOrElse(row, COUNTERPARTY_ACCOUNT_NUMBER, ""),
                required(row, COUNTERPARTY_NAME),
                required(row, TYPE),
                textOrElse(row, COMMENT, ""),
                dateTime(row, TRANSACTION_DATETIME),
                dateTime(row, BOOKING_DATE).toLocalDate(),
                amount(row),
                // Optional, unlike everything above it: a row without one is still a transaction,
                // it simply carries nothing for a later import to recognise it by.
                text(row, BANK_ID));
    }

    private static String required(Row row, int column) {
        String value = text(row, column);
        if (value == null) {
            throw invalid(row, column, "az érték hiányzik");
        }
        return value;
    }

    private static String textOrElse(Row row, int column, String fallback) {
        String value = text(row, column);
        return value == null ? fallback : value;
    }

    /**
     * A temporal cell, however the export happens to carry it: a real date cell, or -- as the
     * current export writes them -- ISO text, with or without a time of day.
     */
    private static LocalDateTime dateTime(Row row, int column) {
        Cell cell = row.getCell(column);
        if (isDateCell(cell)) {
            return cell.getLocalDateTimeCellValue();
        }

        String value = required(row, column);
        try {
            return value.length() > 10
                    ? LocalDateTime.parse(value.replace(' ', 'T'))
                    : LocalDate.parse(value).atStartOfDay();
        } catch (DateTimeParseException exception) {
            throw invalid(row, column, "nem értelmezhető dátum: '" + value + "'");
        }
    }

    private static long amount(Row row) {
        Cell cell = row.getCell(AMOUNT);
        if (cell != null && cell.getCellType() == CellType.NUMERIC && !DateUtil.isCellDateFormatted(cell)) {
            return Math.round(cell.getNumericCellValue());
        }

        String value = required(row, AMOUNT);
        try {
            // Amounts are whole forints, but a text cell may still carry grouping spaces (the
            // Hungarian locale groups with a non-breaking one) or a decimal comma.
            return new BigDecimal(value.replaceAll("[\\s ]", "").replace(',', '.'))
                    .setScale(0, RoundingMode.HALF_UP)
                    .longValueExact();
        } catch (ArithmeticException | NumberFormatException exception) {
            throw invalid(row, AMOUNT, "nem értelmezhető összeg: '" + value + "'");
        }
    }

    private static ExcelImportException invalid(Row row, int column, String problem) {
        return new ExcelImportException("A fájl " + (row.getRowNum() + 1) + ". sorában a(z) '"
                + EXPECTED_HEADERS.get(column) + "' oszlop hibás: " + problem + ".");
    }

    /** A cell's text, stripped, or null when the cell is missing, blank or only whitespace. */
    private static String text(Row row, int column) {
        Cell cell = row.getCell(column);
        if (cell == null) {
            return null;
        }

        String value = switch (cell.getCellType()) {
            case STRING -> cell.getStringCellValue();
            case FORMULA -> formulaText(cell);
            case NUMERIC -> isDateCell(cell)
                    ? cell.getLocalDateTimeCellValue().toString()
                    // Not Double.toString: an account number is a 16-digit whole number, which that
                    // would render in scientific notation.
                    : plain(cell.getNumericCellValue());
            case BOOLEAN -> String.valueOf(cell.getBooleanCellValue());
            default -> "";
        };

        return value.isBlank() ? null : value.strip();
    }

    private static boolean isDateCell(Cell cell) {
        return cell != null && cell.getCellType() == CellType.NUMERIC && DateUtil.isCellDateFormatted(cell);
    }

    private static String formulaText(Cell cell) {
        try {
            return cell.getStringCellValue();
        } catch (IllegalStateException exception) {
            return plain(cell.getNumericCellValue());
        }
    }

    private static String plain(double value) {
        return BigDecimal.valueOf(value).stripTrailingZeros().toPlainString();
    }
}
