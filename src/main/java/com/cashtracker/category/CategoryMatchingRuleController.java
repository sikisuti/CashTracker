package com.cashtracker.category;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/category-matching-rules")
public class CategoryMatchingRuleController {

    private final CategoryMatchingRuleService service;

    public CategoryMatchingRuleController(CategoryMatchingRuleService service) {
        this.service = service;
    }

    /** Every rule in matching order -- oldest first, which is the order that decides a tie. */
    @GetMapping
    public List<CategoryMatchingRuleDto> getAll() {
        return service.findAll();
    }

    /**
     * Adds a rule and files the uncategorised transactions it matches, answering with the stored
     * rule and how many of them there were; 400 if the keyword is blank or the category is unknown,
     * 409 if the category already matches on that keyword.
     */
    @PostMapping
    public ResponseEntity<AddedMatchingRuleDto> add(@RequestBody NewMatchingRuleRequest request) {
        if (request.category() == null || request.category().isBlank()) {
            throw new IllegalArgumentException("'category' is required");
        }

        return ResponseEntity.status(HttpStatus.CREATED)
                .body(service.add(request.category(), request.keyword()));
    }

    /**
     * Removes a rule; 404 if there is none by that id. Nothing comes back, and nothing already
     * filed under the rule is unfiled -- see {@link CategoryMatchingRuleService#delete(long)}.
     */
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

    /** A rule that is already there is not a malformed request, so it is answered apart from one. */
    @ExceptionHandler(DuplicateMatchingRuleException.class)
    @ResponseStatus(HttpStatus.CONFLICT)
    public String handleDuplicateRule(DuplicateMatchingRuleException exception) {
        return exception.getMessage();
    }
}
