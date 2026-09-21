package com.cashtracker.dailybalance;

import com.cashtracker.category.Category;
import com.cashtracker.category.CategoryRepository;
import com.cashtracker.correction.Correction;
import com.cashtracker.correction.CorrectionDto;
import com.cashtracker.correction.CorrectionRepository;
import com.cashtracker.correction.UpcomingCorrectionDto;
import com.cashtracker.transaction.Transaction;
import com.cashtracker.transaction.TransactionDto;
import com.cashtracker.transaction.TransactionRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.BiConsumer;

@Service
public class DailyBalanceService {

    private final DailyBalanceRepository repository;
    private final TransactionRepository transactionRepository;
    private final CorrectionRepository correctionRepository;
    private final CategoryRepository categoryRepository;
    private final UnpairedSpendService unpairedSpend;
    private final BalanceRecalculationService recalculation;

    public DailyBalanceService(DailyBalanceRepository repository, TransactionRepository transactionRepository,
            CorrectionRepository correctionRepository, CategoryRepository categoryRepository,
            UnpairedSpendService unpairedSpend, BalanceRecalculationService recalculation) {
        this.repository = repository;
        this.transactionRepository = transactionRepository;
        this.correctionRepository = correctionRepository;
        this.categoryRepository = categoryRepository;
        this.unpairedSpend = unpairedSpend;
        this.recalculation = recalculation;
    }

    /**
     * Daily balances in the closed date range {@code [from, to]}, oldest first, each carrying the
     * spending no correction accounts for. That figure is worked out for the whole range at once
     * rather than day by day: both halves of it are read from grouped totals over the whole table,
     * so asking for one day costs what asking for a year does.
     */
    @Transactional(readOnly = true)
    public List<DailyBalanceDto> findInRange(LocalDate from, LocalDate to) {
        if (from.isAfter(to)) {
            throw new IllegalArgumentException("'from' (" + from + ") must not be after 'to' (" + to + ")");
        }

        List<DailyBalance> balances =
                repository.findByDateGreaterThanEqualAndDateLessThanOrderByDateAsc(from, to.plusDays(1));
        Map<LocalDate, Long> spend = unpairedSpend.forDays(balances);

        return balances.stream()
                .map(balance -> DailyBalanceDto.from(balance, spend.getOrDefault(balance.getDate(), 0L)))
                .toList();
    }

    /** Everything stored about one day, or empty when no balance row exists for it. */
    @Transactional(readOnly = true)
    public Optional<DayDetailsDto> findDetails(LocalDate date) {
        return repository.findByDate(date).map(balance -> new DayDetailsDto(
                DailyBalanceDto.from(balance, unpairedSpend.forDay(balance)),
                transactionRepository.findByDailyBalanceIdOrderByTransactionDateTimeAscIdAsc(balance.getId()).stream()
                        .map(TransactionDto::from)
                        .toList(),
                correctionRepository.findByDailyBalanceIdOrderByIdAsc(balance.getId()).stream()
                        .map(CorrectionDto::from)
                        .toList()));
    }

    /**
     * Marks a day reviewed (or not), returning empty when no balance row exists for it.
     *
     * <p>The days after it are worked out again afterwards. A tick is not only a note that
     * somebody checked the day: it says the figure standing there is right, which is what every
     * unreviewed day after it is then built on, and it is also what lets the week ending on that
     * day be sampled as history -- see {@link BalanceRecalculationService}. Unticking one hands
     * that day back to the arithmetic. The day's own figure is read back after the recalculation,
     * so what the checkbox gets is the day as it now stands.
     */
    @Transactional
    public Optional<DailyBalanceDto> setReviewed(LocalDate date, boolean reviewed) {
        return repository.findByDate(date).map(balance -> {
            balance.setReviewed(reviewed);
            DailyBalance saved = repository.save(balance);
            recalculation.recalculate();
            return DailyBalanceDto.from(saved, unpairedSpend.forDay(saved));
        });
    }

    /**
     * Adds a correction to a day, returning it as it was stored. Empty when the day has no stored
     * balance -- there is nothing to hang the correction on. A day already reviewed, a category no
     * longer there, or a transaction that is not the day's own, is a bad request instead: the day
     * exists, the correction asked for is not one it can take.
     *
     * <p>The unreviewed days from this one on are worked out again afterwards, as they are after
     * every other write to a correction: a correction standing on a day nobody has checked is part
     * of what that day's balance is made of. See {@link BalanceRecalculationService}.
     *
     * <p>The correction claims the transactions the request names, and usually names none: pairing
     * is a separate edit, made from the panel once the row is on screen beside the day's
     * transactions. The one caller that names any is the button at the end of a transaction's row,
     * which writes the correction and its claim on that transaction together -- neither half of
     * that is worth storing without the other. What it claims is taken with the amount as written,
     * unlike {@link #setPairedTransactions}, which has no amount to go on and so stores the sum.
     */
    @Transactional
    public Optional<CorrectionDto> addCorrection(LocalDate date, CorrectionRequest request) {
        return openDay(date).map(balance -> {
            Category category = categoryRepository.findByName(request.category())
                    .orElseThrow(() -> new IllegalArgumentException(
                            "no category named '" + request.category() + "'"));

            CorrectionDto stored = CorrectionDto.from(correctionRepository.save(new Correction(balance, category,
                    request.comment().strip(), request.amount(), request.onlyMove(),
                    ownTransactions(request.pairedTransactionIds(), balance, date))));
            recalculation.recalculate();
            return stored;
        });
    }

    /**
     * Rewrites a correction's own fields -- category, comment, amount and flag -- and returns it as
     * it was stored. Empty when the day has no stored balance or holds no such correction, as for
     * every other edit addressed at one; a reviewed day or a category no longer there is a bad
     * request instead, exactly as when the correction was added.
     *
     * <p>What the correction claims is not touched: pairing is its own edit, made from the same
     * panel, and a form that quietly released a row's transactions because it does not show them
     * would take away more than it was asked to. See {@link Correction#edit} for what an amount
     * typed against a paired correction means.
     */
    @Transactional
    public Optional<CorrectionDto> updateCorrection(LocalDate date, long correctionId, CorrectionRequest request) {
        return editCorrection(date, correctionId, (correction, balance) -> correction.edit(
                categoryRepository.findByName(request.category())
                        .orElseThrow(() -> new IllegalArgumentException(
                                "no category named '" + request.category() + "'")),
                request.comment().strip(), request.amount(), request.onlyMove()));
    }

    /**
     * The corrections filed under {@code category} on the days after {@code date}, oldest first --
     * what the form offers while a correction is being written against one of that day's
     * transactions. The movement was expected further on, by the projection or by whoever put it
     * there, and the transaction on screen turns out to have been it; choosing one brings it back
     * to the transaction instead of writing a second correction beside it (see
     * {@link #claimTransaction}).
     *
     * <p>A blank category is an empty list rather than a bad request: a transaction no category
     * has been worked out for matches nothing, which is a truthful answer and one the form already
     * knows how to show. The day itself is left out -- its own corrections are paired from the
     * panel, where they are already on screen, rather than brought forward to where they are.
     */
    @Transactional(readOnly = true)
    public List<UpcomingCorrectionDto> findUpcomingCorrections(LocalDate date, String category) {
        if (category == null || category.isBlank()) {
            return List.of();
        }

        return correctionRepository.findUnclaimedFrom(category, date.plusDays(1)).stream()
                .map(UpcomingCorrectionDto::from)
                .toList();
    }

    /**
     * Brings a correction standing on a later day onto the transaction it turns out to have been:
     * it is filed under that transaction's day and claims it, in one edit. Empty when the day has
     * no stored balance or holds no such correction, as for every other edit addressed at one.
     *
     * <p>A move and a pairing together, and deliberately not two requests: half of it stored is a
     * correction sitting on a day it was never meant for, or one claiming nothing on the day it
     * was moved to. Each half keeps the rule it has on its own -- a correction claiming
     * transactions may not leave its day ({@link #moveCorrection}), and neither day may be
     * reviewed -- so a correction already claiming something is a bad request rather than a move
     * that quietly drags its old day's rows along.
     *
     * <p>The amount goes with the claim: the correction comes to be worth what it claims, exactly
     * as pairing one from the panel makes it ({@link Correction#setPairedTransactions}). A figure
     * the projection worked out from a predictions file is an estimate of this transaction, and
     * the transaction is what actually happened.
     */
    @Transactional
    public Optional<CorrectionDto> claimTransaction(LocalDate date, long correctionId, long transactionId) {
        return editCorrection(date, correctionId, (correction, balance) -> {
            if (!correction.getPairedTransactions().isEmpty()) {
                throw new IllegalArgumentException(
                        "correction " + correctionId + " re-categorises transactions of " + date);
            }

            Transaction transaction = transactionRepository.findById(transactionId)
                    .orElseThrow(() -> new IllegalArgumentException("no transaction " + transactionId));
            DailyBalance target = transaction.getDailyBalance();
            if (target.isReviewed()) {
                throw new IllegalArgumentException("day " + target.getDate() + " is already reviewed");
            }

            correction.moveTo(target);
            correction.setPairedTransactions(List.of(transaction));
        });
    }

    /**
     * Removes a correction from a day, pairings and all, and says whether there was one to remove.
     * The join rows go with it: the entity is deleted through the persistence context rather than
     * in batch, so Hibernate clears the collection it owns first -- SQLite would not cascade it.
     * A reviewed day is a bad request, as it is for every other edit to that day's corrections.
     * The unreviewed days are worked out again once it has gone, as after every other write to one.
     */
    @Transactional
    public boolean deleteCorrection(LocalDate date, long correctionId) {
        return openDay(date)
                .flatMap(balance -> correctionRepository.findById(correctionId)
                        .filter(candidate -> candidate.getDailyBalance().getId().equals(balance.getId())))
                .map(correction -> {
                    correctionRepository.delete(correction);
                    recalculation.recalculate();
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
        return editCorrection(date, correctionId, (correction, balance) ->
                correction.setPairedTransactions(ownTransactions(transactionIds, balance, date)));
    }

    /**
     * Releases every transaction a correction claims in one go, leaving the correction itself in
     * the day. Clearing one that claims nothing changes nothing rather than failing: the caller
     * asked for a state that already holds. The amount stays as the pairing left it -- what it was
     * before was overwritten then, and nothing keeps it.
     */
    @Transactional
    public Optional<CorrectionDto> clearPairedTransactions(LocalDate date, long correctionId) {
        return editCorrection(date, correctionId,
                (correction, balance) -> correction.setPairedTransactions(List.of()));
    }

    /**
     * Moves a correction to another day, returning it as it was stored there. Empty when the day
     * has no stored balance or holds no such correction, as for every other edit addressed at one:
     * the caller asked about something that is not there.
     *
     * <p>Everything else the move can fall foul of is a bad request -- the correction is there,
     * and the move asked for is not one it can make. A target day with no stored balance is one
     * such: the target is named in the body rather than in the path, so a target that is not there
     * makes the request wrong rather than the correction missing. Either day being reviewed is
     * another. So is a correction that re-categorises transactions: its pairings are the source
     * day's rows, and a correction may claim none but its own day's, so moving it would have to
     * drag them along or release them behind the caller's back. The panel offers the drag on
     * unpaired rows only; this is the same rule where it cannot be got round.
     *
     * <p>Moving a correction to the day it already sits on changes nothing rather than failing:
     * the caller asked for a state that already holds.
     */
    @Transactional
    public Optional<CorrectionDto> moveCorrection(LocalDate date, long correctionId, LocalDate targetDate) {
        return editCorrection(date, correctionId, (correction, balance) -> {
            if (targetDate.equals(date)) {
                return;
            }

            if (!correction.getPairedTransactions().isEmpty()) {
                throw new IllegalArgumentException(
                        "correction " + correctionId + " re-categorises transactions of " + date);
            }

            correction.moveTo(openDay(targetDate).orElseThrow(
                    () -> new IllegalArgumentException("no daily balance on " + targetDate)));
        });
    }

    /**
     * The checks every edit to one stored correction shares: the day has to exist and still be
     * open, and the correction has to be one of its own. And the one thing every such edit leaves
     * behind: the unreviewed days worked out again, whichever of the correction's fields moved --
     * its amount, the day it stands on, or what it claims, all three of which those balances are
     * built from ({@link BalanceRecalculationService}).
     */
    private Optional<CorrectionDto> editCorrection(
            LocalDate date, long correctionId, BiConsumer<Correction, DailyBalance> edit) {
        return openDay(date).flatMap(balance -> correctionRepository.findById(correctionId)
                .filter(candidate -> candidate.getDailyBalance().getId().equals(balance.getId()))
                .map(correction -> {
                    edit.accept(correction, balance);
                    CorrectionDto stored = CorrectionDto.from(correctionRepository.save(correction));
                    recalculation.recalculate();
                    return stored;
                }));
    }

    /**
     * The transactions a correction may claim, looked up by id: the day's own and no others. A
     * pairing is a claim on money the same day holds, so one naming another day's transaction is
     * the caller's mistake rather than an empty result. Repeats collapse -- a transaction is either
     * claimed or it is not. Null stands for none, which is what a correction added without any
     * sends.
     */
    private List<Transaction> ownTransactions(List<Long> transactionIds, DailyBalance balance, LocalDate date) {
        return transactionIds == null ? List.of() : transactionIds.stream()
                .distinct()
                .map(transactionId -> transactionRepository.findById(transactionId)
                        .filter(candidate -> candidate.getDailyBalance().getId().equals(balance.getId()))
                        .orElseThrow(() -> new IllegalArgumentException(
                                "transaction " + transactionId + " does not belong to " + date)))
                .toList();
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
