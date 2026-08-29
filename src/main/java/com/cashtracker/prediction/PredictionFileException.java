package com.cashtracker.prediction;

/**
 * A predictions file that cannot be read: not JSON, or a line that does not describe a recurring
 * correction.
 *
 * <p>Like {@code ExcelImportException} and unlike the rest of the backend's exception messages,
 * these are written in Hungarian: the controller hands them straight back to the browser, which
 * shows them verbatim in a toast. They are the only way the user learns which line of their file
 * is the problem.
 */
public class PredictionFileException extends RuntimeException {

    public PredictionFileException(String message) {
        super(message);
    }

    public PredictionFileException(String message, Throwable cause) {
        super(message, cause);
    }
}
