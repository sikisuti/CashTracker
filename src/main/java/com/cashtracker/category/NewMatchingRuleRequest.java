package com.cashtracker.category;

/**
 * Body of {@code POST /api/category-matching-rules}. The category is named, not numbered, to match
 * the rest of the API and the picker the screen offers.
 */
public record NewMatchingRuleRequest(String category, String keyword) {
}
