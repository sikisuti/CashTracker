package com.cashtracker.category;

/**
 * A rule that says what an existing one already says. Its own kind rather than an
 * {@link IllegalArgumentException}, because the screen answers it differently: nothing about the
 * request is malformed, the rule is simply already there.
 */
public class DuplicateMatchingRuleException extends RuntimeException {

    public DuplicateMatchingRuleException(String message) {
        super(message);
    }
}
