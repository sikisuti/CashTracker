package com.cashtracker.transaction;

/**
 * The category a transaction is to be filed under, named rather than numbered -- as it is on the
 * way out in {@link TransactionDto}, so the panel sends back the same word it was given.
 *
 * <p>A missing or blank name means no category at all: "nincs kategória" is one of the options the
 * dropdown offers, and an uncategorised row is a state the app already has a word for.
 */
public record TransactionCategoryRequest(String category) {
}
