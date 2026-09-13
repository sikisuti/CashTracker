package com.cashtracker.dailybalance;

import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import com.cashtracker.correction.CorrectionDto;
import com.cashtracker.correction.UpcomingCorrectionDto;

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
     * Adds a correction to a day, returning it as it was stored; 404 if the day has no stored
     * balance, 400 if the day is already reviewed, a field is missing, the category is unknown or a
     * named transaction is not the day's own. Every field is checked here rather than left to the
     * database: a correction with no comment would show as a nameless row in the day panel, which
     * names its corrections by that comment.
     *
     * <p>This is the one place a correction may be written already claiming transactions, and the
     * request that says so writes both halves at once -- see {@link CorrectionRequest}.
     */
    @PostMapping("/{date}/corrections")
    public ResponseEntity<CorrectionDto> addCorrection(
            @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestBody CorrectionRequest request) {
        requireFields(request);

        return service.addCorrection(date, request)
                .map(stored -> ResponseEntity.status(HttpStatus.CREATED).body(stored))
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    /**
     * Rewrites a correction's own fields, returning it as it was stored; 404 if the day or the
     * correction is not there, 400 if the day is already reviewed, a field is missing or the
     * category is unknown. A PUT of the whole correction rather than a PATCH of what changed: the
     * panel edits one in the same form it adds one with, so every field comes back filled and the
     * same checks apply to both. What the correction claims is not part of it -- pairing has its
     * own endpoint under this one, and an edit naming transactions is refused rather than quietly
     * ignored: a caller that sent them meant them to be stored.
     */
    @PutMapping("/{date}/corrections/{correctionId}")
    public ResponseEntity<CorrectionDto> updateCorrection(
            @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @PathVariable long correctionId,
            @RequestBody CorrectionRequest request) {
        requireFields(request);
        if (request.pairedTransactionIds() != null) {
            throw new IllegalArgumentException(
                    "'pairedTransactionIds' is not part of an edit; pair the correction instead");
        }

        return ResponseEntity.of(service.updateCorrection(date, correctionId, request));
    }

    /**
     * The corrections filed under {@code category} on the days after this one, oldest first --
     * what the day panel's correction form lists when it was opened against one of this day's
     * transactions, so a movement already expected further on can be brought back to the
     * transaction it turns out to have been. Always a list, never a 404: the day in the path says
     * where to count from rather than naming a row, and a day with nothing ahead of it under that
     * category has an empty answer rather than a missing one.
     *
     * <p>A missing or blank category is an empty list for the same reason the search's is -- the
     * form sends whatever the transaction is filed under, and a transaction filed under nothing
     * matches nothing.
     */
    @GetMapping("/{date}/corrections/upcoming")
    public List<UpcomingCorrectionDto> getUpcomingCorrections(
            @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestParam(required = false) String category) {
        return service.findUpcomingCorrections(date, category);
    }

    /**
     * Removes a correction from a day together with every pairing it holds; 404 if the day or the
     * correction is not there, 400 if the day is already reviewed. Nothing comes back: the row is
     * gone, and the panel drops it from the list it is already holding.
     */
    @DeleteMapping("/{date}/corrections/{correctionId}")
    public ResponseEntity<Void> deleteCorrection(
            @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @PathVariable long correctionId) {
        return service.deleteCorrection(date, correctionId)
                ? ResponseEntity.noContent().build()
                : ResponseEntity.notFound().build();
    }

    /** Everything a correction has to say, whether it is being added or rewritten. */
    private static void requireFields(CorrectionRequest request) {
        require(request.category() != null && !request.category().isBlank(), "category");
        require(request.comment() != null && !request.comment().isBlank(), "comment");
        require(request.amount() != null, "amount");
        require(request.onlyMove() != null, "onlyMove");
    }

    private static void require(boolean given, String field) {
        if (!given) {
            throw new IllegalArgumentException("'" + field + "' is required");
        }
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

    /**
     * Files a correction under another day, returning it as it was stored there; 404 if the day or
     * the correction is not there, 400 if the target day has no stored balance, either day is
     * already reviewed, or the correction re-categorises transactions. A PUT of the day the
     * correction belongs to rather than a PATCH of the correction: one field is what a move
     * changes, and naming it in the path is what lets the body be a bare date.
     */
    @PutMapping("/{date}/corrections/{correctionId}/day")
    public ResponseEntity<CorrectionDto> moveCorrection(
            @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @PathVariable long correctionId,
            @RequestBody MoveCorrectionRequest request) {
        if (request.date() == null) {
            throw new IllegalArgumentException("'date' is required");
        }

        return ResponseEntity.of(service.moveCorrection(date, correctionId, request.date()));
    }

    /**
     * Brings a correction standing on a later day onto one transaction: it moves to that
     * transaction's day, claims it, and comes to be worth what it claims. 404 if the day or the
     * correction is not there, 400 if there is no such transaction, if either day is already
     * reviewed, or if the correction already re-categorises transactions -- those are its own
     * day's rows, and they do not travel with it.
     *
     * <p>A PUT under the correction, as the move and the pairing it is made of both are, and
     * one request rather than those two in turn: a correction moved but not yet paired is
     * standing on a day nobody chose it for, which is not a state a failed second request should
     * be able to leave behind.
     */
    @PutMapping("/{date}/corrections/{correctionId}/claimed-transaction")
    public ResponseEntity<CorrectionDto> claimTransaction(
            @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @PathVariable long correctionId,
            @RequestBody ClaimTransactionRequest request) {
        if (request.transactionId() == null) {
            throw new IllegalArgumentException("'transactionId' is required");
        }

        return ResponseEntity.of(service.claimTransaction(date, correctionId, request.transactionId()));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public String handleInvalidRequest(IllegalArgumentException exception) {
        return exception.getMessage();
    }
}
