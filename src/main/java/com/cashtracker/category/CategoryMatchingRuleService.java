package com.cashtracker.category;

import com.cashtracker.transaction.Transaction;
import com.cashtracker.transaction.TransactionRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/**
 * The read and write sides of the {@code category_matching_rules} table, as the rules screen edits
 * it.
 *
 * <p>Adding a rule is not only a row: it is also applied at once to the transactions already stored
 * without a category, which is what makes a new rule worth typing rather than something that only
 * affects the next import.
 */
@Service
public class CategoryMatchingRuleService {

    private static final Logger log = LoggerFactory.getLogger(CategoryMatchingRuleService.class);

    private final CategoryMatchingRuleRepository rules;
    private final CategoryRepository categories;
    private final TransactionRepository transactions;

    public CategoryMatchingRuleService(CategoryMatchingRuleRepository rules, CategoryRepository categories,
            TransactionRepository transactions) {
        this.rules = rules;
        this.categories = categories;
        this.transactions = transactions;
    }

    /**
     * Every rule in matching order -- oldest first. The screen lists them in that order rather than
     * alphabetically, because it is the order that decides which of several matching keywords wins,
     * and a list sorted any other way would misrepresent what the table does.
     */
    @Transactional(readOnly = true)
    public List<CategoryMatchingRuleDto> findAll() {
        return rules.findAllByOrderByIdAsc().stream()
                .map(CategoryMatchingRuleDto::from)
                .toList();
    }

    /**
     * Stores a rule and files every uncategorised transaction it matches under its category.
     *
     * @throws IllegalArgumentException if the keyword is blank or no category goes by that name
     * @throws DuplicateMatchingRuleException if the category already has that keyword
     */
    @Transactional
    public AddedMatchingRuleDto add(String categoryName, String keyword) {
        String trimmed = keyword == null ? "" : keyword.trim();
        if (trimmed.isEmpty()) {
            throw new IllegalArgumentException("'keyword' is required");
        }

        Category category = categories.findByName(categoryName)
                .orElseThrow(() -> new IllegalArgumentException("Unknown category: " + categoryName));
        rejectDuplicate(category, trimmed);

        CategoryMatchingRule stored = rules.save(new CategoryMatchingRule(category, trimmed));
        int categorised = applyToUncategorised(stored);

        log.info("Added rule '{}' -> {}, filing {} transaction(s) that had no category",
                trimmed, category.getName(), categorised);
        return new AddedMatchingRuleDto(CategoryMatchingRuleDto.from(stored), categorised);
    }

    /**
     * Removes a rule, or answers false when there is none to remove.
     *
     * <p>The transactions it filed keep their categories. A rule is how a transaction came to be
     * categorised, not a claim the app keeps re-checking, and undoing months of filing because a
     * keyword was retyped is not what deleting a row means here.
     */
    @Transactional
    public boolean delete(long id) {
        if (!rules.existsById(id)) {
            return false;
        }

        rules.deleteById(id);
        return true;
    }

    /**
     * The same keyword under the same category, whatever case it was typed in. Checked here in Java
     * rather than left to the table's {@code UNIQUE (category_id, keyword)}: matching ignores case,
     * so "aldi" beside "ALDI" is a duplicate that the constraint would let through, and SQLite's
     * own case folding is ASCII-only and would miss an accented keyword either way.
     */
    private void rejectDuplicate(Category category, String keyword) {
        boolean alreadyThere = rules.findAllByOrderByIdAsc().stream()
                .anyMatch(rule -> rule.getCategory().getId().equals(category.getId())
                        && rule.getKeyword().equalsIgnoreCase(keyword));

        if (alreadyThere) {
            throw new DuplicateMatchingRuleException(
                    "Category '" + category.getName() + "' already matches on '" + keyword + "'");
        }
    }

    /**
     * Files the transactions that have no category and that the new rule matches, on their comment
     * or on the counterparty's name.
     *
     * <p>Only uncategorised ones: a rule added later does not overrule a category already given,
     * whether the earlier import worked it out or somebody set it by hand.
     *
     * <p>Matched through {@link CategoryMatcher.Rules} holding this one rule, rather than a
     * {@code LIKE} of its own, so the screen and the import agree on what the rule matches -- the
     * same fields, in the same order, down to the case folding, which SQLite would not do for an
     * accented word. The screen must never be stricter than the import: a rule added here has to
     * file everything a re-import would.
     */
    private int applyToUncategorised(CategoryMatchingRule rule) {
        CategoryMatcher.Rules justThisRule = new CategoryMatcher.Rules(List.of(rule));

        List<Transaction> matched = transactions.findByCategoryIsNull().stream()
                .filter(transaction ->
                        justThisRule.firstMatch(transaction.getComment(), transaction.getOwner()) != null)
                .toList();
        if (matched.isEmpty()) {
            return 0;
        }

        matched.forEach(transaction -> transaction.setCategory(rule.getCategory()));
        transactions.saveAll(matched);
        return matched.size();
    }
}
