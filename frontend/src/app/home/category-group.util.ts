import { LOCALE } from '../locale';

/** One category's rows, kept whole -- the rows are grouped under a heading, never summed away. */
export interface CategoryGroup<T> {
  /** The category name, or null for the rows that have none. */
  category: string | null;
  rows: T[];
}

/**
 * Groups rows by category name, alphabetically under `hu` collation, with the uncategorised rows
 * last -- that group is a leftover to be dealt with, not a category, so it does not belong among
 * the named ones. Rows keep the order they arrived in within their group, which for transactions
 * is the order of the day.
 *
 * A blank category counts as no category: a correction carries a plain string rather than a
 * nullable one, so an empty one would otherwise sort ahead of every real name under a blank
 * heading.
 */
export function groupByCategory<T>(
  rows: readonly T[],
  categoryOf: (row: T) => string | null,
): CategoryGroup<T>[] {
  const groups = new Map<string | null, T[]>();

  for (const row of rows) {
    const category = categoryOf(row)?.trim() || null;
    const existing = groups.get(category);

    if (existing) {
      existing.push(row);
    } else {
      groups.set(category, [row]);
    }
  }

  return [...groups]
    .map(([category, grouped]) => ({ category, rows: grouped }))
    .sort((left, right) => {
      if (left.category === null) return 1;
      if (right.category === null) return -1;
      return left.category.localeCompare(right.category, LOCALE);
    });
}
