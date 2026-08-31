package com.cashtracker.transaction;

/**
 * One day's rows added up, keyed by the day they hang off rather than by its date -- the same
 * reason every other per-day query goes through {@code daily_balance_id}: SQLite stores the date
 * column as text, and nothing here has to compare it.
 *
 * <p>Transactions, for the queries in this package; the corrections are summed into the same shape,
 * since the day list subtracts one total from the other.
 *
 * @param dailyBalanceId the day the rows belong to
 * @param amount their total, signed as the bank writes it -- money out is negative
 */
public record DailyAmountSum(Long dailyBalanceId, Long amount) {
}
