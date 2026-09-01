package com.cashtracker.dailybalance;

import java.util.List;

/**
 * The fields a correction is written with, whether it is being added to a day ({@code POST
 * /api/daily-balances/{date}/corrections}) or rewritten in place ({@code PUT …/{correctionId}}).
 * One record for both, because the panel offers one form for both: an edit replaces every field
 * rather than patching one, so it says the same things a new correction does. The category is
 * named rather than numbered, as it is everywhere else a day's rows are read. Amount and flag are
 * boxed so an omitted field is rejected rather than silently read as zero or false -- a correction
 * of nought forints, or one quietly counted as new money, is not what the caller meant to write.
 *
 * <p>{@code pairedTransactionIds} is read when a correction is added and refused when one is
 * edited. Adding it filled is the one gesture that means it: the button at the end of a
 * transaction's row in the day panel, which writes a correction against that transaction and its
 * claim on it in a single request -- so neither can be left standing without the other. Omitted,
 * which is how the day summary's own form sends it, the correction claims nothing and is paired
 * afterwards from the panel. An edit leaves what a correction claims alone, pairing having its own
 * endpoint under this one.
 *
 * <p>Where the ids are given, the amount is taken as written rather than replaced by the sum of
 * what is claimed, as {@code PUT …/paired-transactions} does: that request carries no amount, so
 * the sum is the only figure it could store, whereas here one was typed alongside the claim and a
 * correction may deliberately be worth less than what it points at.
 */
public record CorrectionRequest(String category, String comment, Long amount, Boolean onlyMove,
        List<Long> pairedTransactionIds) {

    /** The correction as the day summary's form writes one: claiming nothing until it is paired. */
    public CorrectionRequest(String category, String comment, Long amount, Boolean onlyMove) {
        this(category, comment, amount, onlyMove, null);
    }
}
