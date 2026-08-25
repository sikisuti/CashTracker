package com.cashtracker.dailybalance;

import com.cashtracker.category.Category;
import com.cashtracker.category.CategoryRepository;
import com.cashtracker.correction.Correction;
import com.cashtracker.correction.CorrectionDto;
import com.cashtracker.correction.CorrectionRepository;
import com.cashtracker.transaction.Transaction;
import com.cashtracker.transaction.TransactionDto;
import com.cashtracker.transaction.TransactionRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.function.BiConsumer;

@Service
public class DailyBalanceService {

    private final DailyBalanceRepository repository;
    private final TransactionRepository transactionRepository;
    private final CorrectionRepository correctionRepository;
    private final CategoryRepository categoryRepository;

    public DailyBalanceService(DailyBalanceRepository repository, TransactionRepository transactionRepository,
            CorrectionRepository correctionRepository, CategoryRepository categoryRepository) {
        this.repository = repository;
        this.transactionRepository = transactionRepository;
        this.correctionRepository = correctionRepository;
        this.categoryRepository = categoryRepository;
    }

    /** Daily balances in the closed date range {@code [from, to]}, oldest first. */
    public List<DailyBalanceDto> findInRange(LocalDate from, LocalDate to) {
        if (from.isAfter(to)) {
            throw new IllegalArgumentException("'from' (" + from + ") must not be after 'to' (" + to + ")");
        }

        return repository.findByDateGreaterThanEqualAndDateLessThanOrderByDateAsc(from, to.plusDays(1)).stream()
                .map(DailyBalanceDto::from)
                .toList();
    }

    /** Everything stored about one day, or empty when no balance row exists for it. */
    @Transactional(readOnly = true)
    public Optional<DayDetailsDto> findDetails(LocalDate date) {
        return repository.findByDate(date).map(balance -> new DayDetailsDto(
                DailyBalanceDto.from(balance),
                transactionRepository.findByDailyBalanceIdOrderByTransactionDateTimeAscIdAsc(balance.getId()).stream()
                        .map(TransactionDto::from)
                        .toList(),
                correctionRepository.findByDailyBalanceIdOrderByIdAsc(balance.getId()).stream()
                        .map(CorrectionDto::from)
                        .toList()));
    }

    /** Marks a day reviewed (or not), returning empty when no balance row exists for it. */
    @Transactional
    public Optional<DailyBalanceDto> setReviewed(LocalDate date, boolean reviewed) {
        return repository.findByDate(date).map(balance -> {
            balance.setReviewed(reviewed);
            return DailyBalanceDto.from(repository.save(balance));
        });
    }

    /**
     * Adds a correction to a day, returning it as it was stored. Empty when the day has no stored
     * balance -- there is nothing to hang the correction on. A day already reviewed, or a category
     * no longer there, is a bad request instead: the day exists, the correction asked for is not
     * one it can take. The new correction claims no transaction; pairing is a separate edit, made
     * from the panel once the row is on screen beside the day's transactions.
     */
    @Transactional
    public Optional<CorrectionDto> addCorrection(LocalDate date, NewCorrectionRequest request) {
        return openDay(date).map(balance -> {
            Category category = categoryRepository.findByName(request.category())
                    .orElseThrow(() -> new IllegalArgumentException(
                            "no category named '" + request.category() + "'"));

            return CorrectionDto.from(correctionRepository.save(new Correction(balance, category,
                    request.comment().strip(), request.amount(), request.onlyMove(), Set.of())));
        });
    }

    /**
     * Removes a correction from a day, pairings and all, and says whether there was one to remove.
     * The join rows go with it: the entity is deleted through the persistence context rather than
     * in batch, so Hibernate clears the collection it owns first -- SQLite would not cascade it.
     * A reviewed day is a bad request, as it is for every other edit to that day's corrections.
     */
    @Transactional
    public boolean deleteCorrection(LocalDate date, long correctionId) {
        return openDay(date)
                .flatMap(balance -> correctionRepository.findById(correctionId)
                        .filter(candidate -> candidate.getDailyBalance().getId().equals(balance.getId())))
                .map(correction -> {
                    correctionRepository.delete(correction);
                    return true;
                })
                .orElse(false);
    }

    /**
     * Sets the transactions a correction re-categorises, replacing whatever it held before. Empty
     * when the day has no stored balance or holds no such correction -- both mean the caller asked
     * about something that is not there. A transaction from another day, or a day already
     * reviewed, is a bad request instead: the target exists, the pairing asked for is not allowed.
     * Repeats in the list collapse, since a transaction is either claimed or it is not.
     *
     * <p>The correction's own amount is rewritten to the sum of what it now claims, overwriting
     * whatever it held -- see {@link Correction#setPairedTransactions}, which owns that rule.
     */
    @Transactional
    public Optional<CorrectionDto> setPairedTransactions(
            LocalDate date, long correctionId, List<Long> transactionIds) {
        return editPairings(date, correctionId, (correction, balance) -> correction.setPairedTransactions(
                transactionIds.stream()
                        .distinct()
                        .map(transactionId -> transactionRepository.findById(transactionId)
                                .filter(candidate -> candidate.getDailyBalance().getId().equals(balance.getId()))
                                .orElseThrow(() -> new IllegalArgumentException(
                                        "transaction " + transactionId + " does not belong to " + date)))
                        .toList()));
    }

    /**
     * Releases every transaction a correction claims in one go, leaving the correction itself in
     * the day. Clearing one that claims nothing changes nothing rather than failing: the caller
     * asked for a state that already holds. The amount stays as the pairing left it -- what it was
     * before was overwritten then, and nothing keeps it.
     */
    @Transactional
    public Optional<CorrectionDto> clearPairedTransactions(LocalDate date, long correctionId) {
        return editPairings(date, correctionId,
                (correction, balance) -> correction.setPairedTransactions(List.of()));
    }

    /**
     * The checks both pairing edits share: the day has to exist and still be open, and the
     * correction has to be one of its own.
     */
    private Optional<CorrectionDto> editPairings(
            LocalDate date, long correctionId, BiConsumer<Correction, DailyBalance> edit) {
        return openDay(date).flatMap(balance -> correctionRepository.findById(correctionId)
                .filter(candidate -> candidate.getDailyBalance().getId().equals(balance.getId()))
                .map(correction -> {
                    edit.accept(correction, balance);
                    return CorrectionDto.from(correctionRepository.save(correction));
                }));
    }

    /**
     * The day a write to a correction has to land on: one that is there, and still open. Empty
     * when the day has no stored balance, so the caller can report that nothing was found; a
     * reviewed day throws instead, since that day exists and the edit is simply not allowed on it.
     */
    private Optional<DailyBalance> openDay(LocalDate date) {
        return repository.findByDate(date).map(balance -> {
            if (balance.isReviewed()) {
                throw new IllegalArgumentException("day " + date + " is already reviewed");
            }

            return balance;
        });
    }
}
