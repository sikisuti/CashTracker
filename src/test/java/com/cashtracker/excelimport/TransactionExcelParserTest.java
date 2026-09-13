package com.cashtracker.excelimport;

import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;

class TransactionExcelParserTest {

    private static final String OUR_ACCOUNT = "1177353504210012";

    private static final List<String> HEADER = List.of(
            "Számlaszám",
            "Ellenoldali számlaszám",
            "Ellenoldali név",
            "Forgalom típusa",
            "Közlemény",
            "Tranzakció kategória",
            "Banki azonosító",
            "Tranzakció időpontja",
            "Könyvelés dátuma",
            "Összeg",
            "Devizanem");

    /** A booked card purchase, as the export writes one: every temporal column as ISO text. */
    private static final List<String> BOOKED = List.of(
            OUR_ACCOUNT, "", "SARKI PÉKSÉG", "VÁSÁRLÁS KÁRTYÁVAL", "6207387929 SARKI PÉKSÉG",
            "Bevásárlás", "2026082508400019522", "2026-08-25 08:40:27", "2026-08-27", "-2363", "HUF");

    /** 0-based column of "Közlemény", which plenty of rows leave empty. */
    private static final int COMMENT = 4;

    /** 0-based column of "Banki azonosító", which the duplicate check keys on. */
    private static final int BANK_ID = 6;

    private final TransactionExcelParser parser = new TransactionExcelParser();

    @Test
    void readsEveryColumnTheMappingNames() {
        List<ImportedRow> rows = parse(List.of(List.of(
                OUR_ACCOUNT, "1177053204210012", "SIKLÓSI-PÓK GABRIELLA", "ÁTUTALÁS (OTP-N BELÜL)",
                "Megtakarítás", "Nem kategorizált", "2026082717200019519", "2026-08-27 17:20:00",
                "2026-08-27", "500000", "HUF")));

        assertThat(rows).containsExactly(new ImportedRow(
                "1177053204210012",
                "SIKLÓSI-PÓK GABRIELLA",
                "ÁTUTALÁS (OTP-N BELÜL)",
                "Megtakarítás",
                LocalDateTime.of(2026, 8, 27, 17, 20),
                LocalDate.of(2026, 8, 27),
                500000L,
                "2026082717200019519"));
    }

    @Test
    void datesTheTransactionByItsBookingDayRatherThanWhenItHappened() {
        assertThat(parse(List.of(BOOKED)))
                .singleElement()
                .satisfies(row -> {
                    assertThat(row.date()).isEqualTo(LocalDate.of(2026, 8, 27));
                    assertThat(row.transactionDateTime()).isEqualTo(LocalDateTime.of(2026, 8, 25, 8, 40, 27));
                });
    }

    @Test
    void storesAMissingCounterpartyAccountNumberAsEmptyRatherThanRejectingTheRow() {
        assertThat(parse(List.of(BOOKED))).singleElement()
                .extracting(ImportedRow::accountNumber)
                .isEqualTo("");
    }

    @Test
    void storesAMissingCommentAsEmptyRatherThanRejectingTheRow() {
        assertThat(parse(List.of(replace(BOOKED, COMMENT, "")))).singleElement()
                .extracting(ImportedRow::comment)
                .isEqualTo("");
    }

    @Test
    void readsTheBankIdentifierTheDuplicateCheckKeysOn() {
        assertThat(parse(List.of(BOOKED)))
                .singleElement()
                .extracting(ImportedRow::bankId)
                .isEqualTo("2026082508400019522");
    }

    @Test
    void leavesTheBankIdentifierNullWhenTheExportHasNoneForARow() {
        assertThat(parse(List.of(replace(BOOKED, BANK_ID, ""))))
                .singleElement()
                .extracting(ImportedRow::bankId)
                .isNull();
    }

    @Test
    void skipsRowsBookedAgainstAnotherAccount() {
        List<String> otherAccount = replace(BOOKED, 0, "1177153304210012");

        assertThat(parse(List.of(otherAccount, BOOKED, otherAccount)))
                .singleElement()
                .extracting(ImportedRow::owner)
                .isEqualTo("SARKI PÉKSÉG");
    }

    @Test
    void skipsRowsTheBankHasNotBookedYet() {
        assertThat(parse(List.of(replace(BOOKED, 8, ""), BOOKED))).hasSize(1);
    }

    @Test
    void stopsAtTheFirstEmptyRow() {
        assertThat(parse(List.of(BOOKED, List.of(), BOOKED))).hasSize(1);
    }

    @Test
    void readsAmountsAndAccountNumbersOutOfNumericCellsWithoutScientificNotation() {
        byte[] file = workbook(sheet -> {
            writeRow(sheet, 14, HEADER);
            Row row = sheet.createRow(15);
            writeCells(row, BOOKED);
            row.getCell(0).setCellValue(1177353504210012d);
            row.getCell(9).setCellValue(-2363d);
        });

        assertThat(parser.parse(new ByteArrayInputStream(file), OUR_ACCOUNT))
                .singleElement()
                .extracting(ImportedRow::amount)
                .isEqualTo(-2363L);
    }

    @Test
    void readsRealDateCellsAsWellAsTheIsoTextTheExportWrites() {
        byte[] file = workbook(sheet -> {
            writeRow(sheet, 14, HEADER);
            Row row = sheet.createRow(15);
            writeCells(row, BOOKED);
            CellStyle dateStyle = sheet.getWorkbook().createCellStyle();
            dateStyle.setDataFormat(sheet.getWorkbook().createDataFormat().getFormat("yyyy-mm-dd hh:mm:ss"));
            row.getCell(7).setCellValue(LocalDateTime.of(2026, 8, 25, 8, 40, 27));
            row.getCell(7).setCellStyle(dateStyle);
            row.getCell(8).setCellValue(LocalDateTime.of(2026, 8, 27, 0, 0));
            row.getCell(8).setCellStyle(dateStyle);
        });

        assertThat(parser.parse(new ByteArrayInputStream(file), OUR_ACCOUNT))
                .singleElement()
                .satisfies(row -> {
                    assertThat(row.transactionDateTime()).isEqualTo(LocalDateTime.of(2026, 8, 25, 8, 40, 27));
                    assertThat(row.date()).isEqualTo(LocalDate.of(2026, 8, 27));
                });
    }

    @Test
    void rejectsAFileWithoutTheExpectedHeaderOnRow15() {
        byte[] file = workbook(sheet -> {
            // The right header, one row too high: the columns are read by position, so a shifted
            // sheet is not the export this parser knows.
            writeRow(sheet, 13, HEADER);
            writeRow(sheet, 14, BOOKED);
        });

        assertThatExceptionOfType(ExcelImportException.class)
                .isThrownBy(() -> parser.parse(new ByteArrayInputStream(file), OUR_ACCOUNT))
                .withMessageContaining("15. sorában");
    }

    @Test
    void rejectsAReorderedHeaderRatherThanImportingTheWrongColumns() {
        byte[] file = workbook(sheet -> writeRow(sheet, 14, replace(HEADER, 3, "Közlemény")));

        assertThatExceptionOfType(ExcelImportException.class)
                .isThrownBy(() -> parser.parse(new ByteArrayInputStream(file), OUR_ACCOUNT));
    }

    @Test
    void namesTheRowAndColumnWhenAMandatoryValueIsMissing() {
        assertThatExceptionOfType(ExcelImportException.class)
                .isThrownBy(() -> parse(List.of(BOOKED, replace(BOOKED, 2, ""))))
                .withMessageContaining("17. sorában")
                .withMessageContaining("Ellenoldali név");
    }

    @Test
    void namesTheRowAndColumnWhenAValueCannotBeRead() {
        assertThatExceptionOfType(ExcelImportException.class)
                .isThrownBy(() -> parse(List.of(replace(BOOKED, 9, "kétezer"))))
                .withMessageContaining("Összeg");
    }

    @Test
    void rejectsSomethingThatIsNotAWorkbookAtAll() {
        assertThatExceptionOfType(ExcelImportException.class)
                .isThrownBy(() -> parser.parse(new ByteArrayInputStream("nem xlsx".getBytes()), OUR_ACCOUNT))
                .withMessageContaining(".xlsx");
    }

    /** Header on row 15, then the given rows under it; an empty list writes an empty row. */
    private List<ImportedRow> parse(List<List<String>> rows) {
        byte[] file = workbook(sheet -> {
            writeRow(sheet, 14, HEADER);
            for (int index = 0; index < rows.size(); index++) {
                writeRow(sheet, 15 + index, rows.get(index));
            }
        });

        return parser.parse(new ByteArrayInputStream(file), OUR_ACCOUNT);
    }

    private static List<String> replace(List<String> row, int column, String value) {
        List<String> copy = new ArrayList<>(row);
        copy.set(column, value);
        return List.copyOf(copy);
    }

    private static void writeRow(Sheet sheet, int index, List<String> values) {
        writeCells(sheet.createRow(index), values);
    }

    private static void writeCells(Row row, List<String> values) {
        for (int column = 0; column < values.size(); column++) {
            Cell cell = row.createCell(column);
            cell.setCellValue(values.get(column));
        }
    }

    private static byte[] workbook(Consumer<Sheet> fill) {
        try (XSSFWorkbook workbook = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            fill.accept(workbook.createSheet("Számlatörténet"));
            workbook.write(out);
            return out.toByteArray();
        } catch (IOException exception) {
            throw new UncheckedIOException(exception);
        }
    }
}
