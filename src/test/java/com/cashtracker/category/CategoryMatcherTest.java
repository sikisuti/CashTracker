package com.cashtracker.category;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class CategoryMatcherTest {

    private static final Category GROCERIES = new Category("Bevásárlás");
    private static final Category UTILITIES = new Category("Számlák, rezsi");

    @Test
    void filesTextUnderTheCategoryOfTheKeywordItContains() {
        CategoryMatcher.Rules rules = rules(rule(GROCERIES, "ALDI"), rule(UTILITIES, "MVM"));

        assertThat(rules.firstMatch("2026.08.25 6207387929 ALDI 32.SZ. -ÉRINTŐ")).isSameAs(GROCERIES);
    }

    @Test
    void matchesAKeywordAnywhereInTheTextRatherThanOnlyAtItsStart() {
        CategoryMatcher.Rules rules = rules(rule(GROCERIES, "PÉKSÉG"));

        assertThat(rules.firstMatch("2026.08.25 6207387929 SARKI PÉKSÉG -ÉRINTŐ")).isSameAs(GROCERIES);
    }

    @Test
    void takesTheFirstMatchingRuleWhenSeveralKeywordsOccur() {
        CategoryMatcher.Rules rules = rules(rule(UTILITIES, "MVM"), rule(GROCERIES, "ALDI"));

        // Both keywords are in there; the earlier rule is the one that decides.
        assertThat(rules.firstMatch("MVM és ALDI egy sorban")).isSameAs(UTILITIES);
    }

    @Test
    void ignoresCaseInBothTheKeywordAndTheText() {
        CategoryMatcher.Rules rules = rules(rule(GROCERIES, "aldi"));

        assertThat(rules.firstMatch("6207387929 ALDI 32.SZ.")).isSameAs(GROCERIES);
    }

    @Test
    void leavesTextNoKeywordMatchesUncategorised() {
        CategoryMatcher.Rules rules = rules(rule(GROCERIES, "ALDI"));

        assertThat(rules.firstMatch("SARKI PÉKSÉG")).isNull();
    }

    @Test
    void categorisesNothingWhenThereAreNoRulesAtAll() {
        assertThat(rules().firstMatch("ALDI 32.SZ.")).isNull();
    }

    @Test
    void treatsAnEmptyOrMissingTextAsUnmatchable() {
        CategoryMatcher.Rules rules = rules(rule(GROCERIES, "ALDI"));

        assertThat(rules.firstMatch((String) null)).isNull();
        assertThat(rules.firstMatch("")).isNull();
        assertThat(rules.firstMatch("   ")).isNull();
    }

    @Test
    void fallsBackToTheNextTextWhenTheFirstMatchesNothing() {
        CategoryMatcher.Rules rules = rules(rule(GROCERIES, "ALDI"));

        // Comment says nothing; the counterparty's name is what files it.
        assertThat(rules.firstMatch("kártyás vásárlás", "ALDI 32.SZ.")).isSameAs(GROCERIES);
    }

    @Test
    void letsTheEarlierTextDecideWhenBothMatchDifferentCategories() {
        CategoryMatcher.Rules rules = rules(rule(GROCERIES, "ALDI"), rule(UTILITIES, "MVM"));

        // The rule matching the second text is the earlier rule, and still does not win: precedence
        // is the field's, so adding a text to search never re-files what the first text filed.
        assertThat(rules.firstMatch("MVM havi számla", "ALDI 32.SZ.")).isSameAs(UTILITIES);
        assertThat(rules.firstMatch("ALDI 32.SZ.", "MVM havi számla")).isSameAs(GROCERIES);
    }

    @Test
    void skipsATextThatIsMissingOrBlankAndKeepsLooking() {
        CategoryMatcher.Rules rules = rules(rule(GROCERIES, "ALDI"));

        assertThat(rules.firstMatch(null, "ALDI 32.SZ.")).isSameAs(GROCERIES);
        assertThat(rules.firstMatch("   ", "ALDI 32.SZ.")).isSameAs(GROCERIES);
    }

    @Test
    void leavesTheRowUncategorisedWhenNoTextMatches() {
        CategoryMatcher.Rules rules = rules(rule(GROCERIES, "ALDI"));

        assertThat(rules.firstMatch("kártyás vásárlás", "SARKI PÉKSÉG")).isNull();
    }

    private static CategoryMatcher.Rules rules(CategoryMatchingRule... ordered) {
        return new CategoryMatcher.Rules(List.of(ordered));
    }

    private static CategoryMatchingRule rule(Category category, String keyword) {
        return new CategoryMatchingRule(category, keyword);
    }
}
