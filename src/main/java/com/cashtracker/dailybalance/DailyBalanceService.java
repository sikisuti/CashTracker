package com.cashtracker.dailybalance;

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
import java.util.function.BiConsumer;

@Service
public class DailyBalanceService {

    private final DailyBalanceRepository repository;
    private final TransactionRepository transactionRepository;
    private final CorrectionRepository correctionRepository;

    public DailyBalanceService(DailyBalanceRepository repository, TransactionRepository transactionRepository,
            CorrectionRepository correctionRepository) {
        this.repository = repository;
        this.transactionRepository = transactionRepository;
        this.correctionRepository = correctionRepository;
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
     * Sets the transactions a correction re-categorises, replacing whatever it held before. Empty
     * when the day has no stored balance or holds no such correction -- both mean the caller asked
     * about something that is not there. A transaction from another day, or a day already
     * reviewed, is a bad request instead: the target exists, the pairing asked for is not allowed.
     * Repeats in the list collapse, since a transaction is either claimed or it is not.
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
     * asked for a state that already holds.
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
        Optional<DailyBalance> day = repository.findByDate(date);
        if (day.isEmpty()) {
            return Optional.empty();
        }

        DailyBalance balance = day.get();
        if (balance.isReviewed()) {
            throw new IllegalArgumentException("day " + date + " is already reviewed");
        }

        return correctionRepository.findById(correctionId)
                .filter(candidate -> candidate.getDailyBalance().getId().equals(balance.getId()))
                .map(correction -> {
                    edit.accept(correction, balance);
                    return CorrectionDto.from(correctionRepository.save(correction));
                });
    }
}
