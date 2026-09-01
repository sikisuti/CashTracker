package com.cashtracker.transaction;

import com.cashtracker.category.Category;
import com.cashtracker.category.CategoryRepository;
import com.cashtracker.dailybalance.DailyBalance;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Optional;

@Service
public class TransactionService {

    private final TransactionRepository repository;
    private final CategoryRepository categories;

    public TransactionService(TransactionRepository repository, CategoryRepository categories) {
        this.repository = repository;
        this.categories = categories;
    }

    public List<TransactionDto> findAll() {
        return repository.findAll().stream()
                .map(TransactionDto::from)
                .toList();
    }

    /**
     * Files a transaction under a category by name, or under none when no name is given, returning
     * it as it was stored. Empty when there is no such transaction; a name no category goes by, or
     * a day already reviewed, is a bad request instead -- the transaction is there, and the filing
     * asked for is not one it can take.
     *
     * <p>A reviewed day refuses this as it refuses every edit to its corrections (see
     * {@code DailyBalanceService}): the day has been gone over, and what its rows are filed under
     * is part of what was settled there. The rule is the panel's, which offers the picker on open
     * days only; it is repeated here, where it cannot be got round.
     *
     * <p>What still re-files a settled day's rows is a matching rule added later, which reaches
     * back over every uncategorised transaction whatever day it sits on. That is the rules table
     * catching up with itself rather than one day being edited, and it is left as it was.
     */
    @Transactional
    public Optional<TransactionDto> setCategory(long transactionId, String categoryName) {
        return repository.findById(transactionId).map(transaction -> {
            DailyBalance day = transaction.getDailyBalance();
            if (day.isReviewed()) {
                throw new IllegalArgumentException("day " + day.getDate() + " is already reviewed");
            }

            transaction.setCategory(named(categoryName));
            return TransactionDto.from(repository.save(transaction));
        });
    }

    /** The category that goes by a name, or null for the want of a name -- never a missing one. */
    private Category named(String categoryName) {
        if (categoryName == null || categoryName.isBlank()) {
            return null;
        }

        return categories.findByName(categoryName)
                .orElseThrow(() -> new IllegalArgumentException("no category named '" + categoryName + "'"));
    }
}
