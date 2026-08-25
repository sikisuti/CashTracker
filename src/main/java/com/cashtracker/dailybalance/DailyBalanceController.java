package com.cashtracker.dailybalance;

import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import com.cashtracker.correction.CorrectionDto;

import java.time.LocalDate;
import java.util.List;

@RestController
@RequestMapping("/api/daily-balances")
public class DailyBalanceController {

    private final DailyBalanceService service;

    public DailyBalanceController(DailyBalanceService service) {
        this.service = service;
    }

    /**
     * Daily balances between {@code from} and {@code to}, both inclusive, both ISO "YYYY-MM-DD".
     * Days with no stored balance are simply absent from the response.
     */
    @GetMapping
    public List<DailyBalanceDto> getInRange(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return service.findInRange(from, to);
    }

    /** One day's balance together with its transactions and corrections; 404 if the day has none. */
    @GetMapping("/{date}")
    public ResponseEntity<DayDetailsDto> getDetails(
            @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return ResponseEntity.of(service.findDetails(date));
    }

    /** Marks a day reviewed or unreviewed; 404 if the day has no stored balance. */
    @PatchMapping("/{date}")
    public ResponseEntity<DailyBalanceDto> update(
            @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestBody DailyBalanceUpdateRequest request) {
        if (request.reviewed() == null) {
            throw new IllegalArgumentException("'reviewed' is required");
        }

        return ResponseEntity.of(service.setReviewed(date, request.reviewed()));
    }

    /**
     * Sets which of the day's transactions a correction re-categorises, replacing whatever it held
     * before; 404 if the day or the correction is not there, 400 if any transaction is not the same
     * day's or the day is already reviewed. A PUT of the whole collection rather than a POST of one
     * member, because that is how the panel edits it: a selection is chosen entire and saved once.
     */
    @PutMapping("/{date}/corrections/{correctionId}/paired-transactions")
    public ResponseEntity<CorrectionDto> setPairedTransactions(
            @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @PathVariable long correctionId,
            @RequestBody PairTransactionsRequest request) {
        if (request.transactionIds() == null) {
            throw new IllegalArgumentException("'transactionIds' is required");
        }

        return ResponseEntity.of(service.setPairedTransactions(date, correctionId, request.transactionIds()));
    }

    /**
     * Releases every transaction a correction claims; 404 if the day or the correction is not
     * there, 400 if the day is already reviewed.
     */
    @DeleteMapping("/{date}/corrections/{correctionId}/paired-transactions")
    public ResponseEntity<CorrectionDto> clearPairedTransactions(
            @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @PathVariable long correctionId) {
        return ResponseEntity.of(service.clearPairedTransactions(date, correctionId));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public String handleInvalidRequest(IllegalArgumentException exception) {
        return exception.getMessage();
    }
}
