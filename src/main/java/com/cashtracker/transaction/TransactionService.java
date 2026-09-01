package com.cashtracker.transaction;

import com.cashtracker.category.Category;
import com.cashtracker.category.CategoryRepository;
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
     * it as it was stored. Empty when there is no such transaction; a name no category goes by is a
     * bad request instead -- the transaction is there, and the filing asked for is not one it can
     * take.
     *
     * <p>Any day's transaction can be re-filed, reviewed or not, unlike the corrections of a day
     * (see {@code DailyBalanceService}). Reviewing settles what a day cost, and a category moves no
     * money: it changes neither the balance nor the spending no correction accounts for. Filing is
     * already done to settled days elsewhere -- a matching rule added today reaches back over every
     * uncategorised transaction whatever day it sits on -- and the rows most worth re-filing by
     * hand are exactly the old ones an import left uncategorised.
     */
    @Transactional
    public Optional<TransactionDto> setCategory(long transactionId, String categoryName) {
        return repository.findById(transactionId).map(transaction -> {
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
