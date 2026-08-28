package com.cashtracker.excelimport;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;

@RestController
@RequestMapping("/api/transactions/import")
public class ExcelImportController {

    private static final Logger log = LoggerFactory.getLogger(ExcelImportController.class);

    private final ExcelImportService service;

    public ExcelImportController(ExcelImportService service) {
        this.service = service;
    }

    /**
     * Imports a bank .xlsx export, answering with how many transactions it stored and how many it
     * already held. A file that cannot be read, or a row that cannot be mapped, is a 400 carrying
     * the reason -- which the browser shows verbatim, so it says which row of which column is at
     * fault.
     */
    @PostMapping
    public ExcelImportResult importFile(@RequestParam("file") MultipartFile file) {
        if (file.isEmpty()) {
            throw new ExcelImportException("A kiválasztott fájl üres.");
        }

        try (InputStream input = file.getInputStream()) {
            return service.importTransactions(input);
        } catch (IOException exception) {
            throw new ExcelImportException("A feltöltött fájl nem olvasható.", exception);
        }
    }

    /** A JSON body rather than bare text, so the browser can read the message off one known field. */
    @ExceptionHandler(ExcelImportException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public ExcelImportError handleUnimportableFile(ExcelImportException exception) {
        log.warn("Excel import rejected: {}", exception.getMessage(), exception);
        return new ExcelImportError(exception.getMessage());
    }
}
