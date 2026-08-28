package com.cashtracker.category;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Locale;

/**
 * Works out a category from the {@code category_matching_rules} table: a rule says that text
 * containing its keyword belongs to its category. A transaction offers more than one text to
 * search -- its comment and the counterparty's name -- and {@link Rules#firstMatch} takes them in
 * the order the caller considers them.
 *
 * <p>The rules are read as a batch and matched against many texts, rather than queried per text.
 * There are few of them and they do not change while an import runs.
 */
@Component
public class CategoryMatcher {

    private final CategoryMatchingRuleRepository repository;

    CategoryMatcher(CategoryMatchingRuleRepository repository) {
        this.repository = repository;
    }

    /** Every rule there is, ready to match against. */
    @Transactional(readOnly = true)
    public Rules load() {
        return new Rules(repository.findAllByOrderByIdAsc());
    }

    /**
     * The rules as they stood when they were read, in the order that decides which of several
     * matching keywords wins.
     *
     * @param ordered oldest rule first. "The first keyword that matches" needs an order to mean
     *        anything, and insertion order is the one a person editing the table can predict --
     *        neither the length of the keyword nor the name of the category has any say.
     */
    public record Rules(List<CategoryMatchingRule> ordered) {

        /**
         * The category the given texts are filed under, or null when no keyword occurs in any of
         * them -- which leaves the row uncategorised, to be filed by hand.
         *
         * <p>The texts are a transaction's fields, and they are tried <em>in the order given</em>:
         * every rule is offered the first text before any rule is offered the second. So a caller
         * passing the comment and then the counterparty name gets exactly what it got when only the
         * comment was searched, with the name deciding just the rows the comment left unfiled.
         * Precedence sits with the field rather than with the rule for that reason: the alternative
         * -- offering each rule both texts in turn -- would let a rule matching the name overrule
         * one matching the comment, and re-file transactions that were already filed.
         *
         * <p>Matching ignores case: bank comments arrive shouted ("6207387929 ALDI 32.SZ."), and a
         * keyword typed in lower case failing to match one would look like the feature was broken
         * rather than like a rule that needs re-typing.
         */
        public Category firstMatch(String... texts) {
            if (texts == null) {
                return null;
            }

            for (String text : texts) {
                Category matched = matchIn(text);
                if (matched != null) {
                    return matched;
                }
            }

            return null;
        }

        /** The category of the first rule whose keyword occurs in this one text. */
        private Category matchIn(String text) {
            if (text == null || text.isBlank()) {
                return null;
            }

            String haystack = text.toLowerCase(Locale.ROOT);
            return ordered.stream()
                    .filter(rule -> haystack.contains(rule.getKeyword().toLowerCase(Locale.ROOT)))
                    .findFirst()
                    .map(CategoryMatchingRule::getCategory)
                    .orElse(null);
        }
    }
}
