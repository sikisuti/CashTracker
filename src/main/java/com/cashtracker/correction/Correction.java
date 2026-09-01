package com.cashtracker.correction;

import com.cashtracker.category.Category;
import com.cashtracker.dailybalance.DailyBalance;
import com.cashtracker.transaction.Transaction;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.JoinTable;
import jakarta.persistence.ManyToMany;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.OrderBy;
import jakarta.persistence.Table;

import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;

@Entity
@Table(name = "corrections")
public class Correction {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(optional = false)
    @JoinColumn(name = "daily_balance_id", nullable = false)
    private DailyBalance dailyBalance;

    @ManyToOne(optional = false)
    @JoinColumn(name = "category_id", nullable = false)
    private Category category;

    @Column(nullable = false)
    private String comment;

    @Column(nullable = false)
    private long amount;

    @Column(name = "only_move", nullable = false)
    private boolean onlyMove;

    /**
     * Whether the balance projection wrote this correction from a predictions file, as against
     * somebody entering it from the day panel. Only the generated ones are the projection's to
     * clear and write again, every run regenerating the whole horizon; a correction dragged onto a
     * day ahead by hand is not model output and survives.
     */
    @Column(nullable = false)
    private boolean generated;

    /**
     * The transactions this correction re-categorises, in the order the day lists them. Nothing
     * stops two corrections claiming the same transaction: splitting one bank charge across
     * several categories is exactly that.
     */
    @ManyToMany
    @JoinTable(
            name = "correction_paired_transactions",
            joinColumns = @JoinColumn(name = "correction_id"),
            inverseJoinColumns = @JoinColumn(name = "transaction_id"))
    @OrderBy("transactionDateTime asc, id asc")
    private Set<Transaction> pairedTransactions = new LinkedHashSet<>();

    protected Correction() {
    }

    /** A correction somebody entered: everything but the projection's own output. */
    public Correction(DailyBalance dailyBalance, Category category, String comment, long amount, boolean onlyMove,
            Collection<Transaction> pairedTransactions) {
        this(dailyBalance, category, comment, amount, onlyMove, pairedTransactions, false);
    }

    public Correction(DailyBalance dailyBalance, Category category, String comment, long amount, boolean onlyMove,
            Collection<Transaction> pairedTransactions, boolean generated) {
        this.dailyBalance = dailyBalance;
        this.category = category;
        this.comment = comment;
        this.amount = amount;
        this.onlyMove = onlyMove;
        this.pairedTransactions = new LinkedHashSet<>(pairedTransactions);
        this.generated = generated;
    }

    public Long getId() {
        return id;
    }

    public DailyBalance getDailyBalance() {
        return dailyBalance;
    }

    /**
     * Files the correction under another day, amount, category and comment unchanged -- it is the
     * same adjustment, counted against a different balance. Whether this correction may make the
     * move is the service's to decide: that is what knows both days, and what its pairings would
     * mean on the far one.
     */
    public void moveTo(DailyBalance day) {
        this.dailyBalance = day;
    }

    /**
     * Rewrites everything about the correction but the day it belongs to and what it claims: the
     * same row, saying something else. Every field is replaced rather than the changed ones
     * patched, because the form that sends this offers all of them at once.
     *
     * <p>The amount is taken as given even on a correction that claims transactions, where pairing
     * had set it to their sum. A correction may be worth less than what it points at -- a bank
     * charge split across two categories, a withdrawal only part of which was a known expense --
     * and the remainder is counted as spending like any other, so a figure typed here is a real
     * answer rather than a contradiction. Whether {@code generated} still describes the row is not
     * reconsidered: the next projection replaces it either way, which is what the flag is for.
     */
    public void edit(Category category, String comment, long amount, boolean onlyMove) {
        this.category = category;
        this.comment = comment;
        this.amount = amount;
        this.onlyMove = onlyMove;
    }

    public Category getCategory() {
        return category;
    }

    public String getComment() {
        return comment;
    }

    public long getAmount() {
        return amount;
    }

    public boolean isOnlyMove() {
        return onlyMove;
    }

    public boolean isGenerated() {
        return generated;
    }

    public Set<Transaction> getPairedTransactions() {
        return Collections.unmodifiableSet(pairedTransactions);
    }

    /**
     * Replaces every pairing at once -- the correction is re-categorising this set of transactions
     * and no other. An empty collection releases them all, leaving the correction itself in place.
     * The existing set is emptied rather than swapped for a new one, so Hibernate sees the change
     * as edits to the collection it is managing.
     *
     * <p>Claiming any transaction also rewrites the amount to their sum: a correction that
     * re-categorises transactions is worth exactly what it re-categorises, so the two cannot be
     * left to disagree. The figure typed in by hand is overwritten and does not come back --
     * releasing the pairings again leaves the sum standing, there being no earlier amount kept
     * anywhere to restore. Summed over the stored set rather than the argument, so a list naming
     * one transaction twice still counts it once.
     */
    public void setPairedTransactions(Collection<Transaction> transactions) {
        pairedTransactions.clear();
        pairedTransactions.addAll(transactions);

        if (!pairedTransactions.isEmpty()) {
            amount = pairedTransactions.stream().mapToLong(Transaction::getAmount).sum();
        }
    }
}
