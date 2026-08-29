package com.cashtracker.transaction;

/**
 * One day's transactions added up, keyed by the day they hang off rather than by its date -- the
 * same reason every other per-day query goes through {@code daily_balance_id}: SQLite stores the
 * date column as text, and nothing here has to compare it.
 *
 * @param dailyBalanceId the day the transactions belong to
 * @param amount their total, signed as the bank writes it -- money out is negative
 */
public record DailyAmountSum(Long dailyBalanceId, Long amount) {
}
