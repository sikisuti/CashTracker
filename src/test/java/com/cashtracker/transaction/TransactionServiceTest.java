package com.cashtracker.transaction;

import com.cashtracker.category.Category;
import com.cashtracker.category.CategoryRepository;
import com.cashtracker.dailybalance.DailyBalance;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class TransactionServiceTest {

    @Mock
    private TransactionRepository repository;

    @Mock
    private CategoryRepository categories;

    @InjectMocks
    private TransactionService service;

    private static final LocalDate DATE = LocalDate.of(2026, 8, 19);

    @Test
    void filesTheTransactionUnderTheNamedCategory() {
        Transaction transaction = transaction(null);
        Category groceries = new Category("Elelmiszer");
        when(repository.findById(7L)).thenReturn(Optional.of(transaction));
        when(categories.findByName("Elelmiszer")).thenReturn(Optional.of(groceries));
        when(repository.save(transaction)).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.setCategory(7L, "Elelmiszer")).get()
                .satisfies(stored -> assertThat(stored.category()).isEqualTo("Elelmiszer"));
        assertThat(transaction.getCategory()).isSameAs(groceries);
    }

    @Test
    void replacesTheCategoryTheTransactionAlreadyHad() {
        Transaction transaction = transaction(new Category("Lakas"));
        Category groceries = new Category("Elelmiszer");
        when(repository.findById(7L)).thenReturn(Optional.of(transaction));
        when(categories.findByName("Elelmiszer")).thenReturn(Optional.of(groceries));
        when(repository.save(transaction)).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.setCategory(7L, "Elelmiszer")).get()
                .satisfies(stored -> assertThat(stored.category()).isEqualTo("Elelmiszer"));
    }

    /** "nincs kategoria" is one of the options the dropdown offers, so it has to be storable. */
    @Test
    void leavesTheTransactionUncategorisedWhenNoNameIsGiven() {
        Transaction transaction = transaction(new Category("Elelmiszer"));
        when(repository.findById(7L)).thenReturn(Optional.of(transaction));
        when(repository.save(transaction)).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.setCategory(7L, null)).get()
                .satisfies(stored -> assertThat(stored.category()).isNull());
        assertThat(transaction.getCategory()).isNull();
    }

    @Test
    void readsABlankNameAsNoCategoryRatherThanAMissingOne() {
        Transaction transaction = transaction(new Category("Elelmiszer"));
        when(repository.findById(7L)).thenReturn(Optional.of(transaction));
        when(repository.save(transaction)).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.setCategory(7L, "  ")).get()
                .satisfies(stored -> assertThat(stored.category()).isNull());
    }

    /** The transaction is there and the filing asked for is not one it can take. */
    @Test
    void rejectsANameNoCategoryGoesBy() {
        Transaction transaction = transaction(new Category("Elelmiszer"));
        when(repository.findById(7L)).thenReturn(Optional.of(transaction));
        when(categories.findByName("Nincs ilyen")).thenReturn(Optional.empty());

        assertThatIllegalArgumentException()
                .isThrownBy(() -> service.setCategory(7L, "Nincs ilyen"))
                .withMessageContaining("Nincs ilyen");
        assertThat(transaction.getCategory().getName()).isEqualTo("Elelmiszer");
        verify(repository, never()).save(any());
    }

    @Test
    void filesNothingWhenThereIsNoSuchTransaction() {
        when(repository.findById(7L)).thenReturn(Optional.empty());

        assertThat(service.setCategory(7L, "Elelmiszer")).isEmpty();
        verify(repository, never()).save(any());
    }

    /** The day has been gone over, and what its rows are filed under was settled with it. */
    @Test
    void refusesToFileATransactionOfAReviewedDay() {
        DailyBalance reviewed = new DailyBalance(DATE, 4818549, false, false, true);
        Transaction transaction = new Transaction(reviewed, "kartyas vasarlas",
                LocalDateTime.of(2026, 8, 19, 10, 30), -3200, "1234", "Bolt", "kenyer", null);
        when(repository.findById(7L)).thenReturn(Optional.of(transaction));

        assertThatIllegalArgumentException()
                .isThrownBy(() -> service.setCategory(7L, "Elelmiszer"))
                .withMessageContaining("already reviewed");
        assertThat(transaction.getCategory()).isNull();
        verify(repository, never()).save(any());
    }

    /** The day is settled either way: clearing a category is as much an edit as writing one. */
    @Test
    void refusesToUnfileATransactionOfAReviewedDay() {
        DailyBalance reviewed = new DailyBalance(DATE, 4818549, false, false, true);
        Category groceries = new Category("Elelmiszer");
        Transaction transaction = new Transaction(reviewed, "kartyas vasarlas",
                LocalDateTime.of(2026, 8, 19, 10, 30), -3200, "1234", "Bolt", "kenyer", groceries);
        when(repository.findById(7L)).thenReturn(Optional.of(transaction));

        assertThatIllegalArgumentException().isThrownBy(() -> service.setCategory(7L, null));
        assertThat(transaction.getCategory()).isSameAs(groceries);
    }

    private static Transaction transaction(Category category) {
        return new Transaction(new DailyBalance(DATE, 4818549, false, false, false), "kartyas vasarlas",
                LocalDateTime.of(2026, 8, 19, 10, 30), -3200, "1234", "Bolt", "kenyer", category);
    }
}
