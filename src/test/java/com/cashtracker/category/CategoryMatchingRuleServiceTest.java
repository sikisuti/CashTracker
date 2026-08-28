package com.cashtracker.category;

import com.cashtracker.dailybalance.DailyBalance;
import com.cashtracker.transaction.Transaction;
import com.cashtracker.transaction.TransactionRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class CategoryMatchingRuleServiceTest {

    private static final Category GROCERIES = category(1L, "Bevásárlás");
    private static final Category UTILITIES = category(2L, "Számlák, rezsi");

    @Mock
    private CategoryMatchingRuleRepository rules;

    @Mock
    private CategoryRepository categories;

    @Mock
    private TransactionRepository transactions;

    @InjectMocks
    private CategoryMatchingRuleService service;

    @Test
    void listsTheRulesInMatchingOrderRatherThanAlphabetically() {
        when(rules.findAllByOrderByIdAsc())
                .thenReturn(List.of(rule(10L, UTILITIES, "MVM"), rule(11L, GROCERIES, "ALDI")));

        assertThat(service.findAll()).containsExactly(
                new CategoryMatchingRuleDto(10L, "Számlák, rezsi", "MVM"),
                new CategoryMatchingRuleDto(11L, "Bevásárlás", "ALDI"));
    }

    @Test
    void filesTheUncategorisedTransactionsANewRuleMatches() {
        givenCategory(GROCERIES);
        givenStoredRuleId(10L);
        Transaction aldi = transaction("6207387929 ALDI 32.SZ. -ÉRINTŐ", null);
        Transaction bakery = transaction("SARKI PÉKSÉG", null);
        when(transactions.findByCategoryIsNull()).thenReturn(List.of(aldi, bakery));

        AddedMatchingRuleDto added = service.add("Bevásárlás", "ALDI");

        assertThat(added.categorised()).isEqualTo(1);
        assertThat(added.rule()).isEqualTo(new CategoryMatchingRuleDto(10L, "Bevásárlás", "ALDI"));
        assertThat(aldi.getCategory()).isSameAs(GROCERIES);
        assertThat(bakery.getCategory()).isNull();
        verify(transactions).saveAll(List.of(aldi));
    }

    @Test
    void matchesTheBacklogTheSameWayAnImportDoes() {
        givenCategory(GROCERIES);
        givenStoredRuleId(10L);
        // Shouted comment, keyword typed in lower case, and the keyword sits mid-comment: exactly
        // what CategoryMatcher allows, and the rules screen must not be stricter than the import.
        Transaction shouted = transaction("2026.08.25 6207387929 ALDI 32.SZ.", null);
        when(transactions.findByCategoryIsNull()).thenReturn(List.of(shouted));

        assertThat(service.add("Bevásárlás", "aldi").categorised()).isEqualTo(1);
        assertThat(shouted.getCategory()).isSameAs(GROCERIES);
    }

    @Test
    void filesABacklogRowOnTheCounterpartyNameToo() {
        givenCategory(GROCERIES);
        givenStoredRuleId(10L);
        // The import searches the name as well as the comment, and the screen must not be stricter.
        Transaction byName = transaction("kártyás vásárlás", "ALDI 32.SZ.", null);
        when(transactions.findByCategoryIsNull()).thenReturn(List.of(byName));

        assertThat(service.add("Bevásárlás", "ALDI").categorised()).isEqualTo(1);
        assertThat(byName.getCategory()).isSameAs(GROCERIES);
    }

    @Test
    void leavesTransactionsThatAlreadyHaveACategoryAlone() {
        givenCategory(UTILITIES);
        givenStoredRuleId(10L);
        // The repository only offers up the uncategorised ones, so a filed transaction is never
        // even a candidate -- a rule added later does not overrule a category already given.
        when(transactions.findByCategoryIsNull()).thenReturn(List.of());

        assertThat(service.add("Számlák, rezsi", "MVM").categorised()).isZero();
        verify(transactions, never()).saveAll(any());
    }

    @Test
    void trimsTheKeywordBeforeStoringIt() {
        givenCategory(GROCERIES);
        givenStoredRuleId(10L);
        when(transactions.findByCategoryIsNull()).thenReturn(List.of());

        assertThat(service.add("Bevásárlás", "  ALDI  ").rule().keyword()).isEqualTo("ALDI");
    }

    @Test
    void rejectsAKeywordOfNothingButSpace() {
        assertThatIllegalArgumentException().isThrownBy(() -> service.add("Bevásárlás", "   "));
        verify(rules, never()).save(any());
    }

    @Test
    void rejectsARuleForACategoryThatDoesNotExist() {
        when(categories.findByName("Nincs ilyen")).thenReturn(Optional.empty());

        assertThatIllegalArgumentException().isThrownBy(() -> service.add("Nincs ilyen", "ALDI"));
        verify(rules, never()).save(any());
    }

    @Test
    void rejectsAKeywordTheCategoryAlreadyMatchesOnWhateverCaseItIsTypedIn() {
        givenCategory(GROCERIES);
        when(rules.findAllByOrderByIdAsc()).thenReturn(List.of(rule(10L, GROCERIES, "ALDI")));

        // Matching ignores case, so this rule would say nothing the stored one does not already.
        assertThatExceptionOfType(DuplicateMatchingRuleException.class)
                .isThrownBy(() -> service.add("Bevásárlás", "aldi"));
        verify(rules, never()).save(any());
    }

    @Test
    void allowsTheSameKeywordUnderAnotherCategory() {
        givenCategory(UTILITIES);
        givenStoredRuleId(11L);
        when(rules.findAllByOrderByIdAsc()).thenReturn(List.of(rule(10L, GROCERIES, "ALDI")));
        when(transactions.findByCategoryIsNull()).thenReturn(List.of());

        assertThat(service.add("Számlák, rezsi", "ALDI").rule().category()).isEqualTo("Számlák, rezsi");
    }

    @Test
    void removesARuleAndLeavesWhatItAlreadyFiledAsItIs() {
        when(rules.existsById(10L)).thenReturn(true);

        assertThat(service.delete(10L)).isTrue();
        verify(rules).deleteById(10L);
        verify(transactions, never()).saveAll(any());
    }

    @Test
    void reportsARuleThatIsNotThereRatherThanDeletingNothingQuietly() {
        when(rules.existsById(99L)).thenReturn(false);

        assertThat(service.delete(99L)).isFalse();
        verify(rules, never()).deleteById(any());
    }

    private void givenCategory(Category category) {
        when(categories.findByName(category.getName())).thenReturn(Optional.of(category));
    }

    /** The save, answering with the rule as the database numbered it. */
    private void givenStoredRuleId(long id) {
        lenient().when(rules.save(any(CategoryMatchingRule.class))).thenAnswer(invocation -> {
            CategoryMatchingRule saved = invocation.getArgument(0);
            ReflectionTestUtils.setField(saved, "id", id);
            return saved;
        });
    }

    private static Category category(long id, String name) {
        Category category = new Category(name);
        ReflectionTestUtils.setField(category, "id", id);
        return category;
    }

    private static CategoryMatchingRule rule(long id, Category category, String keyword) {
        CategoryMatchingRule rule = new CategoryMatchingRule(category, keyword);
        ReflectionTestUtils.setField(rule, "id", id);
        return rule;
    }

    private static Transaction transaction(String comment, Category category) {
        return transaction(comment, "Tulajdonos", category);
    }

    private static Transaction transaction(String comment, String owner, Category category) {
        DailyBalance day = new DailyBalance(LocalDate.of(2026, 8, 25), 1000L, false, false, false);
        return new Transaction(day, "Kártyás vásárlás", LocalDateTime.of(2026, 8, 25, 10, 0), -3000L,
                "12345678-12345678", owner, comment, category);
    }
}
