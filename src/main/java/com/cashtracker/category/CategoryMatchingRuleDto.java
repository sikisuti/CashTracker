package com.cashtracker.category;

/**
 * One matching rule as the rules screen lists it. The category is named rather than numbered, as
 * it is everywhere else a stored row is read out.
 */
public record CategoryMatchingRuleDto(Long id, String category, String keyword) {

    public static CategoryMatchingRuleDto from(CategoryMatchingRule rule) {
        return new CategoryMatchingRuleDto(rule.getId(), rule.getCategory().getName(), rule.getKeyword());
    }
}
