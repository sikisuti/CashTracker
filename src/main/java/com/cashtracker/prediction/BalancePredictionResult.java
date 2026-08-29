package com.cashtracker.prediction;

/**
 * What a run of the projection wrote.
 *
 * @param days how many days it worked out a balance for -- zero when there was nothing to project,
 *     which is the answer for a database holding no day at all and for one whose first predicted
 *     day is already past the horizon
 * @param corrections how many recurring corrections it placed across those days
 */
public record BalancePredictionResult(int days, int corrections) {
}
