package com.cashtracker.saving;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.LocalDate;

/**
 * An amount held outside the bank account this database tracks -- a bond, a deposit, cash put by --
 * over the span of days it stood for.
 *
 * <p>Nothing books a transaction for such money, so it never reaches a {@code DailyBalance}. What
 * is stored instead is the figure itself and when it counted, and the balance curve adds the day's
 * figure to the day's balance.
 *
 * <p>{@code from} is inclusive and {@code to} exclusive, so a figure that changed is two rows whose
 * spans meet on one date -- which is how the legacy export writes it, and what the predictions file
 * means by its own {@code endDate}. A null {@code to} is the figure still standing: it counts from
 * its start onwards, forever.
 */
@Entity
@Table(name = "savings")
public class Saving {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "from_date", nullable = false)
    private LocalDate from;

    /** Exclusive, and null for a saving that has not ended. */
    @Column(name = "to_date")
    private LocalDate to;

    @Column(nullable = false)
    private long amount;

    @Column(nullable = false)
    private String comment;

    protected Saving() {
    }

    public Saving(LocalDate from, LocalDate to, long amount, String comment) {
        set(from, to, amount, comment);
    }

    /**
     * Rewrites every field at once, which is the only way the app edits one: the dialog opens a
     * stored saving with all four filled and saves all four back.
     */
    public void set(LocalDate from, LocalDate to, long amount, String comment) {
        this.from = from;
        this.to = to;
        this.amount = amount;
        this.comment = comment == null ? "" : comment;
    }

    public Long getId() {
        return id;
    }

    public LocalDate getFrom() {
        return from;
    }

    public LocalDate getTo() {
        return to;
    }

    public long getAmount() {
        return amount;
    }

    public String getComment() {
        return comment;
    }
}
