package com.cashtracker.excelimport;

/**
 * What an import did.
 *
 * @param imported transactions stored
 * @param skipped rows the database already held, recognised by their bank identifier
 */
public record ExcelImportResult(int imported, int skipped) {
}
