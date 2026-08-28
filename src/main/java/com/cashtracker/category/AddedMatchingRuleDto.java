package com.cashtracker.category;

/**
 * A rule as it was stored, together with how many transactions it filed on the way in.
 *
 * <p>The count is part of the answer rather than something the screen works out afterwards: a new
 * rule reaches back over transactions the import left uncategorised, and that is the whole point of
 * adding one, so the caller is told how much of the backlog it cleared.
 *
 * @param categorised transactions that had no category and whose comment contains the keyword.
 */
public record AddedMatchingRuleDto(CategoryMatchingRuleDto rule, int categorised) {
}
