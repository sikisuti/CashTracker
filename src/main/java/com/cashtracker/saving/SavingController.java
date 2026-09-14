package com.cashtracker.saving;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/savings")
public class SavingController {

    private final SavingService service;

    public SavingController(SavingService service) {
        this.service = service;
    }

    /**
     * Every saving, earliest span first. The whole table rather than a date range: the balance
     * curve applies the spans itself, over a year of days at once, and there are only ever a few
     * dozen rows to apply.
     */
    @GetMapping
    public List<SavingDto> getAll() {
        return service.findAll();
    }

    /** Stores a saving, answering with it as stored; 400 if a field is missing or the span ends before it begins. */
    @PostMapping
    public ResponseEntity<SavingDto> add(@RequestBody SavingRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.add(request));
    }

    /**
     * Rewrites a saving, answering with it as stored; 404 if there is none by that id, 400 if a
     * field is missing or the span ends before it begins. A PUT of all four fields rather than a
     * PATCH of what changed: the dialog edits one in the form it adds one with, so all four come
     * back filled.
     */
    @PutMapping("/{id}")
    public ResponseEntity<SavingDto> update(@PathVariable long id, @RequestBody SavingRequest request) {
        return ResponseEntity.of(service.update(id, request));
    }

    /** Removes a saving; 404 if there is none by that id. */
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable long id) {
        return service.delete(id)
                ? ResponseEntity.noContent().build()
                : ResponseEntity.notFound().build();
    }

    @ExceptionHandler(IllegalArgumentException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public String handleInvalidRequest(IllegalArgumentException exception) {
        return exception.getMessage();
    }
}
