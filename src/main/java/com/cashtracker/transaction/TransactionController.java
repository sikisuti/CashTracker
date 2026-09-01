package com.cashtracker.transaction;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/transactions")
public class TransactionController {

    private final TransactionService service;

    public TransactionController(TransactionService service) {
        this.service = service;
    }

    @GetMapping
    public List<TransactionDto> getAll() {
        return service.findAll();
    }

    /**
     * Files a transaction under another category, answering with the transaction as it was stored;
     * 404 if there is no such transaction, 400 if no category goes by that name or the day it sits
     * on is already reviewed. A PUT of the one field rather than a PATCH of the transaction: a
     * category is all this can change, and naming it in the path is what lets the body be the bare
     * name.
     *
     * <p>Addressed at the transaction rather than at the day holding it, unlike the day panel's
     * edits to a correction. A correction is one of its day's own rows -- added to a day, moved
     * between days -- whereas a transaction is filed where it already sits, and which day that is
     * the transaction itself knows.
     */
    @PutMapping("/{id}/category")
    public ResponseEntity<TransactionDto> setCategory(
            @PathVariable long id,
            @RequestBody TransactionCategoryRequest request) {
        return ResponseEntity.of(service.setCategory(id, request.category()));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public String handleInvalidRequest(IllegalArgumentException exception) {
        return exception.getMessage();
    }
}
