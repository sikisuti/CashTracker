package com.cashtracker.excelimport;

/**
 * A file that cannot be imported: not a workbook at all, missing the expected header, or holding a
 * row that does not map to a transaction.
 *
 * <p>Unlike the rest of the backend's exception messages, these are written in Hungarian: the
 * controller hands them straight back to the browser, which shows them verbatim in a toast. They
 * are the only way the user learns which row of their file is the problem.
 */
public class ExcelImportException extends RuntimeException {

    public ExcelImportException(String message) {
        super(message);
    }

    public ExcelImportException(String message, Throwable cause) {
        super(message, cause);
    }
}
